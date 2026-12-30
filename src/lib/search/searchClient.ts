/**
 * What the site's download and stream clients share: the parser and stall
 * guard of an event stream, the download formats and artifact addresses, and
 * the browser's request that pins a downloaded version.
 */

import type { MintOptions } from './v1Wire.ts';

import { asRecord } from '../asRecord.ts';
import { SEARCH_BASE } from './browserBase.ts';
import { type Known } from './types.ts';
import { isWithdrawnRefusal, THIS_VERSION_WITHDRAWN, withdrawal } from './withdrawn.ts';

export { SEARCH_BASE };

/**
 * Incremental SSE frame parser. Feed it decoded text chunks (any split points);
 * it calls onFrame(eventName, data) per complete frame. Comment lines (": ping"
 * heartbeats) are skipped; multiple data: lines join with '\n' per the SSE spec.
 * Text held for a frame not yet ended past `maxPending` characters throws a
 * FrameTooLongError.
 */
export function makeSseParser(
    onFrame: (event: string, data: string) => void,
    maxPending: number = Infinity,
) {
    let buf = '';
    return (chunk: string) => {
        buf += chunk;
        let idx: number;
        // Frames end at a blank line. The engine emits \n\n; tolerate \r\n\r\n too.
        while ((idx = buf.search(/\n\n|\r\n\r\n/)) !== -1) {
            const raw = buf.slice(0, idx);
            buf = buf.slice(idx + (buf[idx] === '\r' ? 4 : 2));
            let event = 'message';
            const data: string[] = [];
            for (const line of raw.split(/\r?\n/)) {
                if (!line || line.startsWith(':')) continue;
                const colon = line.indexOf(':');
                const field = colon === -1 ? line : line.slice(0, colon);
                let value = colon === -1 ? '' : line.slice(colon + 1);
                if (value.startsWith(' ')) value = value.slice(1);
                if (field === 'event') event = value;
                else if (field === 'data') data.push(value);
            }
            if (data.length) onFrame(event, data.join('\n'));
        }
        if (buf.length > maxPending) throw new FrameTooLongError(maxPending);
    };
}

/** A frame that ran past the parser's `maxPending` characters unended. */
export class FrameTooLongError extends Error {
    constructor(maxPending: number) {
        super(`An event stream frame ran past ${maxPending} characters without ending.`);
        this.name = 'FrameTooLongError';
    }
}

export type DatasetFormat = Exclude<Known<MintOptions['format']>, undefined>;

// The three formats the Datasets API and a Studio card's export route render,
// in the order the download sheet offers them. Which of them a given dataset
// can produce comes from its own options document (an xlsx over Excel's row
// limit reports itself unavailable), so this list sets only the label and the
// order.
export const DATASET_FORMATS: readonly { id: DatasetFormat; label: string }[] = [
    { id: 'csv', label: 'CSV' },
    { id: 'xlsx', label: 'Excel' },
    { id: 'parquet', label: 'Parquet' },
];

/** The address a browser or fetch uses for an artifact's `url`, which is
 *  root-relative (`/api/datasets/{spec}/{cv}/files/{digest}`). */
export const artifactHref = (url: string, base: string = SEARCH_BASE): string => `${base}${url}`;

/** Default inactivity ceiling between reader.read() completions. The engine sends ': ping' heartbeat comments, so a healthy
 *  stream never goes this long between chunks. Exported so tests can assert
 *  the wired-through default without hardcoding the number twice. */
export const DEFAULT_STALL_TIMEOUT_MS = 45000;

/** Race a single reader.read() against an inactivity timer. Resolves 'stalled'
 *  if the timer wins; otherwise resolves the read result (or rejects with
 *  whatever reader.read() rejected with, e.g. AbortError on a user abort) and
 *  clears the timer either way, so nothing outlives one iteration. */
export function readOrStall(
    reader: ReadableStreamDefaultReader<Uint8Array>,
    ms: number,
): Promise<ReadableStreamReadResult<Uint8Array> | 'stalled'> {
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => resolve('stalled'), ms);
        reader.read().then(
            (result) => {
                clearTimeout(timer);
                resolve(result);
            },
            (err) => {
                clearTimeout(timer);
                reject(err);
            },
        );
    });
}

export type SearchShareMode = 'live' | 'snapshot';

/** Waits between the attempts of `pinDownloadedVersion`; one more attempt follows each. */
const PIN_RETRY_DELAYS_MS = [500, 1000];

// The pin route polls a first capture for up to 50 s (CAPTURE_POLL_DEADLINE_MS in
// src/app/api/download-pin/route.ts). One attempt waits 55 s for it, and the whole
// sequence 60 s, so a slow pin delays the file by a minute at most.
const PIN_ATTEMPT_TIMEOUT_MS = 55_000;
const PIN_DEADLINE_MS = 60_000;

type PinOptions = {
    /** Stops the attempts and the waits between them, for a caller that went away. */
    signal?: AbortSignal;
    retryDelaysMs?: readonly number[];
    attemptTimeoutMs?: number;
    deadlineMs?: number;
};

/** Resolves after `ms`, or at once when `signal` aborts. */
const sleep = (ms: number, signal: AbortSignal) =>
    new Promise<void>((resolve) => {
        const timer = setTimeout(done, ms);

        function done() {
            clearTimeout(timer);
            signal.removeEventListener('abort', done);
            resolve();
        }

        signal.addEventListener('abort', done, { once: true });
    });

/**
 * Asks the site to pin a version it just downloaded (POST /api/download-pin,
 * which holds the principal): the version, so the version link in the
 * bundle keeps opening. A `/v2` download sends `keep`, the digest its version
 * is kept by (keepDigest in versionRequest.ts). A network error or a 5xx answer is retried after
 * each delay in `retryDelaysMs`; a 4xx answer is final. A timeout is final
 * too: the server remembers a version while its pin runs, so a retry would
 * get an instant 204 and report a pin that has not happened. Resolves to
 * 'pinned' or 'failed', so a pin that fails never loses the download that
 * called it. A final failure is logged here, an abort by `signal` is not. It
 * rejects only when the refusal says the version was withdrawn, with the
 * `withdrawal` whose sentence the route's detail holds: the file link is
 * refused as well, so the caller fails the download in place of opening it.
 */
export async function pinDownloadedVersion(
    req: { specId: string; contentVersion: string; definition: unknown; keep?: string },
    {
        signal,
        retryDelaysMs = PIN_RETRY_DELAYS_MS,
        attemptTimeoutMs = PIN_ATTEMPT_TIMEOUT_MS,
        deadlineMs = PIN_DEADLINE_MS,
    }: PinOptions = {},
): Promise<'pinned' | 'failed'> {
    const deadline = AbortSignal.timeout(deadlineMs);
    const stop = signal ? AbortSignal.any([signal, deadline]) : deadline;

    for (let attempt = 0; ; attempt += 1) {
        let failure: unknown;
        let withdrawn: Error | null = null;

        if (signal?.aborted) {
            return 'failed';
        }

        try {
            const res = await fetch('/api/download-pin', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(req),
                signal: AbortSignal.any([stop, AbortSignal.timeout(attemptTimeoutMs)]),
            });

            if (res.ok) {
                return 'pinned';
            }

            if (res.status < 500) {
                console.warn('Version pin refused', res.status);

                const body = asRecord(await res.json().catch(() => null));

                if (!isWithdrawnRefusal(body)) {
                    return 'failed';
                }

                withdrawn =
                    body?.['detail'] === THIS_VERSION_WITHDRAWN
                        ? withdrawal(THIS_VERSION_WITHDRAWN)
                        : withdrawal();
            }

            failure = new Error(`Version pin answered ${res.status}`);
        } catch (error) {
            if (signal?.aborted) {
                return 'failed';
            }

            if (error instanceof DOMException && error.name === 'TimeoutError') {
                console.warn('Version pin timed out', error);

                return 'failed';
            }

            failure = error;
        }

        if (withdrawn) {
            throw withdrawn;
        }

        const delay = retryDelaysMs[attempt];

        if (delay === undefined || stop.aborted) {
            console.warn('Version pin request failed', failure);

            return 'failed';
        }

        await sleep(delay, stop);

        if (stop.aborted) {
            if (!signal?.aborted) {
                console.warn('Version pin request failed', failure);
            }

            return 'failed';
        }
    }
}

/** Shown beside a finished download whose version pin failed. */
export const PIN_FAILED_NOTE = 'The dataset link in the file stays open for at least 30 days.';
