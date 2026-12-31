/**
 * What the site's download and stream clients share: the parser and stall
 * guard of an event stream, and the download formats.
 */

import { SEARCH_BASE } from './browserBase.ts';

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

export type DatasetFormat = 'csv' | 'xlsx' | 'parquet';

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
