import { randomUUID } from 'node:crypto';
import http from 'node:http';
import https from 'node:https';
import { Writable } from 'node:stream';

import type { Job, JobLoadMetadata, Table } from '@google-cloud/bigquery';

/**
 * A load job's `configuration.load`, its destination table aside: the keys
 * the client takes beside it for the job itself, or as an alias, are left out.
 */
export type LoadConfiguration = Omit<
    JobLoadMetadata,
    'jobId' | 'jobPrefix' | 'location' | 'projectId' | 'reservation' | 'format'
>;

/** One load job's insert, its file still to be written to the stream loadUpload returns. */
export type LoadRequest = {
    table: Table;
    metadata: LoadConfiguration;
    jobId: string;
    /** The client's request headers, its credentials among them. */
    headers: Headers;
};

/** The URL of a load's multipart upload: the job insert and its file in one request. */
export const uploadUrl = (table: Table): URL =>
    new URL(
        `${table.bigQuery.apiEndpoint}/upload/bigquery/v2/projects/${encodeURIComponent(table.dataset.projectId)}/jobs?uploadType=multipart`,
    );

type ErrorList = { errors?: unknown } | null | undefined;

const reasonsOf = (list: ErrorList): string[] => [
    ...new Set(
        (Array.isArray(list?.errors) ? list.errors : []).flatMap((entry: unknown) => {
            const { reason } = Object(entry) as { reason?: unknown };

            return typeof reason === 'string' && /^\w{1,64}$/.test(reason) ? [reason] : [];
        }),
    ),
];

/** BigQuery's answer as an error, by its HTTP status, kept in `code` as the
 *  client's ApiError has it, and its reason words. BigQuery's own message can
 *  quote a row, so it is left out. */
const refusal = (status: number | undefined, list: ErrorList): Error =>
    Object.assign(
        new Error(
            [
                status === undefined
                    ? 'BigQuery refused the job'
                    : `BigQuery answered with HTTP ${status}`,
                ...reasonsOf(list),
            ].join(', '),
        ),
        { code: status, errors: reasonsOf(list).map((reason) => ({ reason })) },
    );

/** The refusal an error of the client's stands for, or the error itself when
 *  BigQuery answered nothing. */
export const withoutRows = (error: unknown): unknown => {
    const { code, errors, response } = Object(error) as Record<string, unknown>;

    // Node's AggregateError of refused connections has `errors` too, with no reason.
    const answered =
        response ||
        typeof code === 'number' ||
        (Array.isArray(errors) && errors.some((entry) => Object(entry).reason !== undefined));

    return answered ? refusal(typeof code === 'number' ? code : undefined, { errors }) : error;
};

const refusalOf = (status: number, body: string): Error => {
    try {
        return refusal(status, (JSON.parse(body) as { error?: ErrorList } | null)?.error);
    } catch {
        // A body that is not JSON gives no reason.
        return refusal(status, null);
    }
};

/**
 * The stream of one load's file, sent as BigQuery's multipart upload: the
 * job insert under `jobId` in the table's location, then the file as the
 * second part. Its HTTP request is the stream's own, so destroying the
 * stream aborts the request and closes its connection, whether or not the
 * body has ended.
 *
 * The stream emits `job` once BigQuery answers the insert with its job, and
 * `complete` once that job is DONE without an error. It fails on any other
 * answer, with the HTTP status as the error's `code`, on a job DONE with an
 * error, and on a request that fails, with Node's error `code`. Its `finish`
 * waits for `complete`.
 */
export const loadUpload = ({ table, metadata, jobId, headers }: LoadRequest): Writable => {
    const url = uploadUrl(table);
    const boundary = randomUUID();
    const insert = {
        configuration: {
            load: {
                ...metadata,
                destinationTable: {
                    projectId: table.dataset.projectId,
                    datasetId: table.dataset.id,
                    tableId: table.id,
                },
            },
        },
        jobReference: { jobId, projectId: table.dataset.projectId, location: table.location },
    };
    const controller = new AbortController();
    const request = (url.protocol === 'http:' ? http : https).request(url, {
        method: 'POST',
        headers: {
            ...Object.fromEntries(headers),
            'content-type': `multipart/related; boundary=${boundary}`,
        },
        signal: controller.signal,
    });
    let job: Job | undefined;
    // The client stops reading the job once it has no `complete` listener.
    // Its `error` listener stays, since a read already in flight still
    // emits `error`, which throws with no listener.
    const stopPolling = () => job?.removeAllListeners('complete');

    const stream = new Writable({
        write(chunk: Buffer, _encoding, done) {
            if (request.write(chunk)) {
                done();
            } else {
                request.once('drain', () => done());
            }
        },
        final(done) {
            request.end(`\r\n--${boundary}--\r\n`);
            // `finish` waits for the job's end, as the client's stream does.
            stream.once('complete', () => done());
        },
        destroy(error, done) {
            controller.abort();
            stopPolling();
            done(error);
        },
    });

    request.on('error', (error) => stream.destroy(error));
    request.on('response', (response) => {
        const chunks: Buffer[] = [];

        response.on('data', (chunk: Buffer) => chunks.push(chunk));
        response.on('error', (error) => stream.destroy(error));
        response.on('end', () => {
            // An upload destroyed before its answer ended has no job to report.
            if (stream.destroyed) {
                return;
            }

            const body = Buffer.concat(chunks).toString('utf8');
            const status = response.statusCode ?? 0;

            if (status < 200 || status >= 300) {
                stream.destroy(refusalOf(status, body));
                return;
            }

            let reference: { jobId?: string; location?: string; projectId?: string } | undefined;

            try {
                reference = (JSON.parse(body) as { jobReference?: typeof reference }).jobReference;
            } catch {
                // A body that is not JSON names no job.
            }

            if (reference?.jobId === undefined) {
                stream.destroy(new Error('BigQuery answered the upload with no job'));
                return;
            }

            job = table.bigQuery.job(reference.jobId, {
                location: reference.location,
                projectId: reference.projectId,
            });
            stream.emit('job', job);
            // The client polls the job while it has a `complete` listener.
            job.on('error', (error: Error) => stream.destroy(error)).on('complete', () => {
                stopPolling();
                stream.emit('complete', job);
            });
        });
    });

    request.write(
        `--${boundary}\r\ncontent-type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(insert)}\r\n` +
            `--${boundary}\r\ncontent-type: application/octet-stream\r\n\r\n`,
    );

    return stream;
};
