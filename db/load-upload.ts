import { randomUUID } from 'node:crypto';
import http from 'node:http';
import https from 'node:https';
import { Writable } from 'node:stream';

import type { Job, JobLoadMetadata, Table } from '@google-cloud/bigquery';

/** Without the destination table and the keys the client takes for the job itself. */
export type LoadConfiguration = Omit<
    JobLoadMetadata,
    'jobId' | 'jobPrefix' | 'location' | 'projectId' | 'reservation' | 'format'
>;

export type LoadRequest = {
    table: Table;
    metadata: LoadConfiguration;
    jobId: string;
    headers: Headers;
};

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

/** BigQuery's message can quote a row, so the error has only the status and reason words. */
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

/** The refusal a client error stands for, or the error itself when BigQuery answered nothing. */
export const withoutRows = (error: unknown): unknown => {
    const { code, errors, response } = Object(error) as Record<string, unknown>;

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
        return refusal(status, null);
    }
};

/**
 * The HTTP request belongs to the stream, so destroying the stream aborts the request and closes
 * its connection, whether or not the body has ended.
 *
 * The stream emits `job` once BigQuery answers the insert, and `complete` once that job is DONE
 * without an error, which `finish` waits for. On failure the error's `code` is the HTTP status, or
 * Node's code for a request that fails.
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
    // Stops the client's reads of the job. Its `error` listener stays, since a read in flight still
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
