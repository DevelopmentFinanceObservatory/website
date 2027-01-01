import { randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import fs from 'node:fs/promises';
import type { Writable } from 'node:stream';
import { setTimeout as sleep } from 'node:timers/promises';

import {
    BigQuery,
    type Job,
    type Table,
    type TableField,
    type TableMetadata,
} from '@google-cloud/bigquery';
import type { Pool } from 'pg';

import { buildRuntimePool } from './connection.ts';
import {
    type LoadConfiguration,
    type LoadRequest,
    loadUpload,
    uploadUrl,
    withoutRows,
} from './load-upload.ts';

/** The export modules reach Postgres and BigQuery only through here (eslint.config.mjs). */

export type { TableField };

/** For a connection that stalls where the server's timeout cannot reach it. */
export const QUERY_GRACE_MS = 5_000;

export const CONNECTION_TIMEOUT_MS = 30_000;

/** The client gives up `graceMs` after the server's bound, whether or not the server can answer. */
export const exportPool = (
    env: Record<string, string | undefined>,
    {
        statementMs,
        graceMs = QUERY_GRACE_MS,
        connectionMs = CONNECTION_TIMEOUT_MS,
    }: { statementMs: number; graceMs?: number; connectionMs?: number },
): Pool =>
    buildRuntimePool(env, {
        max: 1,
        statement_timeout: statementMs,
        query_timeout: statementMs + graceMs,
        connectionTimeoutMillis: connectionMs,
    });

export type ExportDb = {
    query<T>(sql: string, params?: unknown[]): Promise<T[]>;
    snapshot<T>(read: (query: ExportDb['query']) => Promise<T>): Promise<T>;
};

/** A failed call destroys its connection, which may have a statement or transaction open. */
export const exportDb = (pool: Pool): ExportDb => ({
    async query(sql, params) {
        // pool.query returns its client with any error.
        const { rows } = await pool.query(sql, params);

        return rows;
    },
    async snapshot(read) {
        const client = await pool.connect();

        try {
            await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');

            const value = await read(async (sql, params) => (await client.query(sql, params)).rows);

            await client.query('COMMIT');
            client.release();

            return value;
        } catch (error) {
            client.release(error instanceof Error ? error : true);
            throw error;
        }
    },
});

const BIGQUERY_TIMEOUT_MS = 2 * 60_000;

/** The client retries and polls without an overall limit, so this bounds a call as a whole. */
const BIGQUERY_CALL_MS = BIGQUERY_TIMEOUT_MS + QUERY_GRACE_MS;

export const MAX_BYTES_BILLED = 1e9;

export const LOAD_TIMEOUT_MS = 2 * 60_000;

export const CANCEL_TIMEOUT_MS = 10_000;

/** BigQuery's cancel is best-effort, so a cancelled load can still have replaced its table. */
export const CONFIRM_TIMEOUT_MS = 20_000;

const CONFIRM_POLL_MS = 2_000;

/** The most one load can take from its start to its outcome: 150 s. */
export const LOAD_SLOT_MS = LOAD_TIMEOUT_MS + CANCEL_TIMEOUT_MS + CONFIRM_TIMEOUT_MS;

/**
 * What a load left in its table, as far as BigQuery confirms it.
 * - `replaced`: the job is DONE without an error. `late` says when that was confirmed: null in
 *   time, `failure` after the client reported a failure, `timeout` after the load's timeout and
 *   cancel.
 * - `kept`: the job is DONE with an error, or the load created no job.
 * - `unknown`: anything else, such as a job still running or a state that cannot be read.
 */
export type Load =
    | { outcome: 'replaced'; late: null | 'timeout' | 'failure' }
    | { outcome: 'kept' | 'unknown'; error: Error };

export type FailedLoad = Extract<Load, { error: Error }>;

export const TIMED_OUT = Symbol('timed out');

export const within = async <T>(work: Promise<T>, ms: number): Promise<T | typeof TIMED_OUT> => {
    const timer = new AbortController();

    try {
        return await Promise.race([
            work,
            sleep<typeof TIMED_OUT>(ms, TIMED_OUT, { signal: timer.signal }).catch(
                (): typeof TIMED_OUT => TIMED_OUT,
            ),
        ]);
    } finally {
        timer.abort();
    }
};

const messageOf = (error: unknown): string =>
    error instanceof Error ? error.message : String(error);

const httpStatus = (error: unknown): number | undefined =>
    typeof error === 'object' && error !== null && 'code' in error && typeof error.code === 'number'
        ? error.code
        : undefined;

/** BigQuery creates no job for a request it did not authenticate or authorise. */
const UNAUTHORISED = new Set([401, 403]);

/** The codes of a request that never reached BigQuery. */
const UNCONNECTED = new Set([
    'ENOTFOUND',
    'EAI_AGAIN',
    'ECONNREFUSED',
    'EHOSTUNREACH',
    'ENETUNREACH',
]);

const unconnected = (error: unknown): boolean =>
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    typeof error.code === 'string' &&
    UNCONNECTED.has(error.code);

/** The table counts as `kept` only when the job id then reads as unknown. */
const REFUSED = new Set([400, 404]);

/**
 * `kept`: DONE with an error. `absent`: BigQuery knows no such id. `unreadable`: the read failed.
 */
const readState = async (
    job: Job,
): Promise<'replaced' | 'kept' | 'running' | 'absent' | 'unreadable'> => {
    try {
        const [metadata] = await job.getMetadata();

        if (metadata.status?.state !== 'DONE') {
            return 'running';
        }

        return metadata.status.errorResult ? 'kept' : 'replaced';
    } catch (error) {
        return httpStatus(error) === 404 ? 'absent' : 'unreadable';
    }
};

/**
 * A failed WRITE_TRUNCATE load leaves its table as it was, so it is `kept`. `onRunning` runs after
 * each read that finds the job running, given half the time left. When it says that it acted the
 * job is read again at once.
 */
const finalState = async (
    job: Job,
    ms: number,
    pollMs: number,
    onRunning: (ms: number) => Promise<boolean> = async () => false,
): Promise<'replaced' | 'kept' | 'unknown'> => {
    const until = Date.now() + ms;

    for (;;) {
        const state = await within(readState(job), Math.max(0, until - Date.now()));

        if (state === 'replaced' || state === 'kept') {
            return state;
        }

        // A timer runs on the event loop's cached clock, which lags Date.now(), so Date.now() can
        // read short of `until` here.
        if (state === TIMED_OUT) {
            return 'unknown';
        }

        if (
            state === 'running' &&
            Date.now() < until &&
            (await onRunning(Math.max(0, until - Date.now()) / 2))
        ) {
            continue;
        }

        const wait = Math.min(pollMs, until - Date.now());

        if (wait <= 0) {
            return 'unknown';
        }

        await sleep(wait);
    }
};

/** `absent`: BigQuery knew no job of that id (a 404), so a job created later has had no cancel. */
const cancelJob = async (job: Job, ms: number): Promise<{ answer: string; absent: boolean }> => {
    const answer = await within(
        job.cancel().then(
            () => null,
            (error: unknown) => ({ error: withoutRows(error) }),
        ),
        ms,
    );

    if (answer === TIMED_OUT) {
        return { answer: `cancel unanswered after ${ms / 1000} s`, absent: false };
    }

    if (answer === null) {
        return { answer: 'cancel accepted', absent: false };
    }

    return {
        answer: `cancel refused: ${messageOf(answer.error)}`,
        absent: httpStatus(answer.error) === 404,
    };
};

/** BigQuery's reference `project:location.job`, which `bq show -j` takes. */
const jobName = (table: Table, jobId: string): string =>
    `job ${table.dataset.projectId}:${table.location === undefined ? '' : `${table.location}.`}${jobId}`;

/**
 * Never rejects, and takes at most `timeoutMs + cancelTimeoutMs + confirmTimeoutMs`.
 *
 * A small file (up to about 512 KiB) fits in the socket buffers, so the end of its read says
 * nothing of the send. Unless its job is read as failed, the load is `kept`, with no cancel, only
 * when the request cannot have reached BigQuery whole or BigQuery refused it: 401 or 403, or 400 or
 * 404 with a job id that then reads as unknown. An aborted upload may create its job after a cancel
 * that BigQuery refused with a 404, so while the last cancel was refused that way, each read that
 * finds the job running sends another. Every error whose job may exist names the job, so it can be
 * read or cancelled by hand.
 */
export const loadWithin = async ({
    table,
    file,
    metadata,
    timeoutMs = LOAD_TIMEOUT_MS,
    cancelTimeoutMs = CANCEL_TIMEOUT_MS,
    confirmTimeoutMs = CONFIRM_TIMEOUT_MS,
    pollMs = CONFIRM_POLL_MS,
    send = loadUpload,
}: {
    table: Table;
    file: string;
    metadata: LoadConfiguration;
    timeoutMs?: number;
    cancelTimeoutMs?: number;
    confirmTimeoutMs?: number;
    pollMs?: number;
    send?: (request: LoadRequest) => Writable;
}): Promise<Load> => {
    const deadline = Date.now() + timeoutMs;
    const jobId = `website_export_${randomUUID()}`;
    const named = jobName(table, jobId);
    let headers: Headers;

    // The request needs its credentials before it sends any byte, so nothing was sent.
    try {
        await fs.stat(file);

        const authorised = await within(
            table.bigQuery.authClient.getRequestHeaders(uploadUrl(table)),
            Math.max(0, deadline - Date.now()),
        );

        if (authorised === TIMED_OUT) {
            return {
                outcome: 'kept',
                error: new Error(`load not sent: no credentials after ${timeoutMs / 1000} s`),
            };
        }

        headers = authorised;
    } catch (error) {
        return {
            outcome: 'kept',
            error: new Error(`load not sent: ${messageOf(error)}`, { cause: error }),
        };
    }

    try {
        const job = table.bigQuery.job(jobId, { location: table.location });
        let inserted = false;
        let sourceEnded = false;
        const upload = send({ table, metadata, jobId, headers });
        const source = createReadStream(file);
        const load = new Promise<void>((resolve, reject) => {
            source.on('end', () => {
                sourceEnded = true;
            });
            source.on('error', reject);
            upload.on('job', () => {
                inserted = true;
            });
            // The upload emits `complete` only for a job DONE without an error.
            upload.on('complete', () => resolve());
            upload.on('error', (error) => reject(withoutRows(error)));
        });

        source.pipe(upload);

        // A load left running past its timeout settles unobserved.
        load.catch(() => undefined);

        let failure: { error: unknown } | undefined;
        let aborted = false;

        try {
            if ((await within(load, Math.max(0, deadline - Date.now()))) !== TIMED_OUT) {
                return { outcome: 'replaced', late: null };
            }

            // Ends the upload's request or its reads of the job, which the code below takes over.
            source.destroy();
            upload.destroy();

            if (!inserted) {
                aborted = true;

                // An incomplete request creates no job, so there is none to cancel.
                if (!sourceEnded) {
                    return {
                        outcome: 'kept',
                        error: new Error(
                            `upload ran past ${timeoutMs / 1000} s and was aborted before its body ended`,
                        ),
                    };
                }
            }
        } catch (error) {
            failure = { error };
            source.destroy();
            upload.destroy();

            const kept = (): Load => ({
                outcome: 'kept',
                error: new Error(`load failed: ${messageOf(error)}`, { cause: error }),
            });
            const keptJob = (): Load => ({
                outcome: 'kept',
                error: new Error(`load failed: ${messageOf(error)}, ${named}`, { cause: error }),
            });

            if (
                !inserted &&
                (!sourceEnded || unconnected(error) || UNAUTHORISED.has(httpStatus(error) ?? 0))
            ) {
                return kept();
            }

            if (
                !inserted &&
                REFUSED.has(httpStatus(error) ?? 0) &&
                (await within(readState(job), Math.max(0, deadline - Date.now()))) === 'absent'
            ) {
                return kept();
            }

            const outcome = await finalState(job, Math.max(0, deadline - Date.now()), pollMs);

            if (outcome === 'replaced') {
                return { outcome: 'replaced', late: 'failure' };
            }

            if (outcome === 'kept') {
                return keptJob();
            }
        }

        let cancel = await cancelJob(job, cancelTimeoutMs);
        const outcome = await finalState(job, confirmTimeoutMs, pollMs, async (ms) => {
            if (!cancel.absent) {
                return false;
            }

            cancel = await cancelJob(job, ms);
            return true;
        });

        if (outcome === 'replaced') {
            return { outcome: 'replaced', late: 'timeout' };
        }

        const ended = aborted
            ? `upload ran past ${timeoutMs / 1000} s and was aborted after its body ended`
            : failure === undefined
              ? `load ran past ${timeoutMs / 1000} s`
              : `load failed: ${messageOf(failure.error)}, its job unconfirmed after ${timeoutMs / 1000} s`;
        return {
            outcome,
            error: new Error(`${ended}, ${cancel.answer}, ${named}`, { cause: failure?.error }),
        };
    } catch (error) {
        // A fault once the request may have started, which can have created the job.
        return {
            outcome: 'unknown',
            error: new Error(`load failed: ${messageOf(error)}, ${named}`, { cause: error }),
        };
    }
};

/** A load that rejects may have sent its request, so its table is `unknown`. */
export const settleLoad = async (load: () => Promise<Load>): Promise<Load> => {
    try {
        return await load();
    } catch (error) {
        return {
            outcome: 'unknown',
            error: new Error(`load failed: ${messageOf(error)}`, { cause: error }),
        };
    }
};

export type ExportBigQuery = {
    location: string;
    tableExists(table: string): Promise<boolean>;
    createTable(table: string, options: TableMetadata): Promise<void>;
    tableFields(table: string): Promise<TableField[]>;
    /** The dataset is the query's default, so it names the dataset's tables alone. */
    query<T>(sql: string, params?: Record<string, string>): Promise<T[]>;
    /** Never rejects. */
    load(table: string, file: string, metadata: LoadConfiguration): Promise<Load>;
};

/** Without `location` it reads the dataset's, and throws when there is none. */
export const exportBigQuery = async ({
    projectId,
    datasetId,
    location,
    bigquery = new BigQuery({ projectId }),
    callMs = BIGQUERY_CALL_MS,
}: {
    projectId: string;
    datasetId: string;
    location?: string;
    bigquery?: BigQuery;
    callMs?: number;
}): Promise<ExportBigQuery> => {
    const call = async <T>(work: Promise<T>): Promise<T> => {
        const answered = work.catch((error: unknown) => {
            throw withoutRows(error);
        });
        const result = await within(answered, callMs);

        if (result === TIMED_OUT) {
            throw new Error(`a BigQuery call ran past ${callMs / 1000} s`);
        }

        return result;
    };

    const datasetLocation =
        location ?? (await call(bigquery.dataset(datasetId).getMetadata()))[0].location;

    if (!datasetLocation) {
        throw new Error(
            `no location for the dataset ${datasetId}: EXPORT_BQ_LOCATION is unset and the dataset names none`,
        );
    }

    const dataset = bigquery.dataset(datasetId, { location: datasetLocation });

    return {
        location: datasetLocation,
        async tableExists(table) {
            const [exists] = await call(dataset.table(table).exists());

            return exists;
        },
        async createTable(table, options) {
            await call(dataset.createTable(table, options));
        },
        async tableFields(table) {
            const [metadata] = await call(dataset.table(table).getMetadata());

            return metadata.schema?.fields ?? [];
        },
        async query(sql, params) {
            const [rows] = await call(
                bigquery.query({
                    query: sql,
                    params,
                    defaultDataset: { projectId, datasetId },
                    maximumBytesBilled: String(MAX_BYTES_BILLED),
                    jobTimeoutMs: BIGQUERY_TIMEOUT_MS,
                    location: datasetLocation,
                }),
            );

            return rows;
        },
        load: (table, file, metadata) =>
            loadWithin({ table: dataset.table(table), file, metadata }),
    };
};
