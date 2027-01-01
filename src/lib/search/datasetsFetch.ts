/**
 * `fetch` for the Datasets API, repeating a refusal the API marks retryable, such as a 503 when an
 * instance's capacity is full. A refusal that names a wait over MAX_RETRY_WAIT_MS goes back to the
 * caller at once. Only a GET or HEAD is repeated.
 *
 * No DOM or Node dependency, so `node --test`, the browser client and the server routes share it.
 */

import type { ProblemDetails } from './v1Wire.ts';

import { apisCall } from '../apis/call.ts';
import { apisFetch, type Fetch } from '../apisAuth.ts';

export const MAX_RETRIES = 3;
export const BASE_DELAY_MS = 500;
export const MAX_RETRY_WAIT_MS = 10_000;

const RETRYABLE_STATUSES = new Set([429, 503]);
const REPEATABLE_METHODS = new Set(['GET', 'HEAD']);

const isRepeatable = (input: string | URL | Request, init: RequestInit | undefined): boolean =>
    REPEATABLE_METHODS.has(
        (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase(),
    );

const isRetryableRefusal = async (res: Response): Promise<boolean> => {
    if (!RETRYABLE_STATUSES.has(res.status)) {
        return false;
    }

    const body: unknown = await res
        .clone()
        .json()
        .catch(() => null);

    return (body as Partial<ProblemDetails> | null)?.retryable === true;
};

export const retryAfterMs = (header: string | null, now: number = Date.now()): number | null => {
    if (!header) {
        return null;
    }

    if (/^\d+$/.test(header.trim())) {
        return Number(header) * 1000;
    }

    const date = Date.parse(header);

    return Number.isNaN(date) ? null : Math.max(0, date - now);
};

const pause = (ms: number, signal?: AbortSignal | null): Promise<void> =>
    new Promise((resolve, reject) => {
        if (signal?.aborted) {
            reject(signal.reason);

            return;
        }

        const onAbort = () => {
            clearTimeout(timer);
            reject(signal?.reason);
        };
        const timer = setTimeout(() => {
            signal?.removeEventListener('abort', onAbort);
            resolve();
        }, ms);

        signal?.addEventListener('abort', onAbort, { once: true });
    });

/** `sleep` must reject once the call's signal aborts. */
export const retryingFetch = ({
    fetchImpl = apisFetch,
    sleep = pause,
}: {
    fetchImpl?: Fetch;
    sleep?: (ms: number, signal?: AbortSignal | null) => Promise<void>;
} = {}): Fetch => {
    return async (input, init) => {
        const repeatable = isRepeatable(input, init);

        for (let retry = 0; ; retry++) {
            const res = await apisCall(fetchImpl, input, init);

            if (!repeatable || retry === MAX_RETRIES || !(await isRetryableRefusal(res))) {
                return res;
            }

            const wait = retryAfterMs(res.headers.get('retry-after')) ?? BASE_DELAY_MS * 2 ** retry;

            if (wait > MAX_RETRY_WAIT_MS) {
                return res;
            }

            await res.body?.cancel();
            await sleep(wait, init?.signal);
        }
    };
};

export const datasetsFetch: Fetch = retryingFetch();
