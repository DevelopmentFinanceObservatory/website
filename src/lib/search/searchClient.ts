import { SEARCH_BASE } from './browserBase.ts';

export { SEARCH_BASE };

/**
 * Takes decoded text split at any point. Comment lines (": ping" heartbeats) are skipped, and
 * multiple data: lines join with '\n' per the SSE spec. An unended frame past `maxPending`
 * characters throws a FrameTooLongError.
 */
export function makeSseParser(
    onFrame: (event: string, data: string) => void,
    maxPending: number = Infinity,
) {
    let buf = '';
    return (chunk: string) => {
        buf += chunk;
        let idx: number;
        // The engine emits \n\n. Tolerate \r\n\r\n too.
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

export class FrameTooLongError extends Error {
    constructor(maxPending: number) {
        super(`An event stream frame ran past ${maxPending} characters without ending.`);
        this.name = 'FrameTooLongError';
    }
}

export type DatasetFormat = 'csv' | 'xlsx' | 'parquet';

// In the order the download sheet offers them. A dataset's options document says which it can have.
export const DATASET_FORMATS: readonly { id: DatasetFormat; label: string }[] = [
    { id: 'csv', label: 'CSV' },
    { id: 'xlsx', label: 'Excel' },
    { id: 'parquet', label: 'Parquet' },
];

/**
 * The engine sends ': ping' heartbeats, so a healthy stream never goes this long between chunks.
 */
export const DEFAULT_STALL_TIMEOUT_MS = 45000;

/** The timer is cleared however the read settles, so nothing outlives one iteration. */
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
