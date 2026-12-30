// How a page's requests to DFO share one pace: a bound on the reads in flight, and the
// allowances DFO reports. DFO counts three of the requests these pages make against an anonymous
// caller's address (contract/v2 `x-metered`): `POST /v2/datasets`, 20 a minute (`write`), and
// `POST /v2/datasets/{id}/versions` with `GET /v2/datasets/{id}/options`, 60 a minute together
// (`versions`). An options answer from an edge cache counts nothing. Each counted response reports
// what is left as `x-ratelimit-remaining`, with `x-ratelimit-reset` the seconds until that count
// starts again. A version request that starts a build also counts against the build limit, 10 a
// minute, and a refusal by that limit reports its own count, so every version request then waits
// for it.
// A dataset, a version, its rows and a graph node are free to read.
//
// Every request of a client built on a pacer passes the pacer's `fetch`, retries included. Once a
// surface has nothing left, the pacer holds the next request there until the count starts again,
// so a build of more than 60 datasets, or a reader's quick picks, wait instead of being refused.
// The stored-data check's reads run in the `pacer`'s lane and oda-counts' conversions in
// `pickLane`, so a reader's pick does not wait behind them.
import { Client } from '@developmentfinance/client';

/**
 * How many reads run at once. A read is the version request, the rows URL and the file behind it.
 * DFO answers an anonymous address's reads from shared workers, so a page takes a few at a time.
 */
export const READ_CONCURRENCY = 4;

/** How many of oda-counts' conversions run at once: the nine series of a pick. */
export const PICK_CONCURRENCY = 9;

/** The longest one attempt may take, in milliseconds: a version request DFO holds for a minute
 *  while it builds, or a minute's hold by the pacer, with room for the answer. */
export const ATTEMPT_TIMEOUT_MS = 120_000;

/** What DFO last said is left of the address's allowance on one surface, and until when, in
 *  milliseconds since the epoch. */
export type Allowance = { remaining: number; until: number };

/** The counts DFO keeps of the requests these pages make. */
export type Surface = 'write' | 'versions';

const VERSIONS_PATH = /^\/v2\/datasets\/[^/]+\/versions$/;
const OPTIONS_PATH = /^\/v2\/datasets\/[^/]+\/options$/;

/** The surface a request counts against, by its method and path, or null for one DFO does not
 *  count. */
export const surfaceOf = (input: RequestInfo | URL, init?: RequestInit): Surface | null => {
    const request = input instanceof Request ? input : undefined;
    const { pathname } = new URL(request?.url ?? String(input), 'https://developmentfinance.org');

    const method = (init?.method ?? request?.method ?? 'GET').toUpperCase();

    if (method === 'GET') {
        return OPTIONS_PATH.test(pathname) ? 'versions' : null;
    }

    if (method !== 'POST') {
        return null;
    }

    if (pathname === '/v2/datasets') {
        return 'write';
    }

    return VERSIONS_PATH.test(pathname) ? 'versions' : null;
};

/** A bound on the tasks that run at once. */
export type Lane = {
    /**
     * Runs `task` once fewer than the lane's limit of tasks run, in the order they came. Aborting
     * `signal` while the task waits takes it out of the queue and rejects with the signal's
     * reason at once. A task that has started handles `signal` itself.
     */
    run: <T>(task: () => Promise<T>, signal?: AbortSignal) => Promise<T>;
};

/** A lane that runs at most `limit` tasks at once. */
export const createLane = (limit: number): Lane => {
    let running = 0;
    const waiting: (() => void)[] = [];

    const release = () => {
        const next = waiting.shift();

        if (next === undefined) {
            running -= 1;
        } else {
            next();
        }
    };

    const slot = (signal: AbortSignal | undefined): Promise<void> =>
        new Promise<void>((resolve, reject) => {
            if (signal?.aborted) {
                reject(signal.reason);

                return;
            }

            const onAbort = () => {
                const at = waiting.indexOf(start);

                if (at !== -1) {
                    waiting.splice(at, 1);
                }

                reject(signal?.reason);
            };
            const start = () => {
                signal?.removeEventListener('abort', onAbort);
                resolve();
            };

            signal?.addEventListener('abort', onAbort, { once: true });
            waiting.push(start);
        });

    return {
        run: async (task, signal) => {
            if (signal?.aborted) {
                throw signal.reason;
            }

            if (running < limit) {
                running += 1;
            } else {
                // A released slot passes straight to the next waiting task, so `running` holds.
                await slot(signal);
            }

            try {
                return await task();
            } finally {
                release();
            }
        },
    };
};

export type Pacer = Lane & {
    /** The platform's `fetch`, held while the request's surface has nothing left, and reading the
     *  allowance off each response, as a client's `fetch`. */
    fetch: typeof globalThis.fetch;
    /** The allowance DFO last reported for `surface`, less the requests sent since, or null
     *  before any report on it or once its window has passed. */
    allowance: (surface: Surface) => Allowance | null;
};

/** Waits `ms`, or rejects with `signal`'s reason once it aborts. */
export const pause = (ms: number, signal: AbortSignal | null | undefined): Promise<void> =>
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

/**
 * A pacer whose lane runs at most `limit` tasks at once. Its `fetch` reads DFO's allowance off
 * every response, one reading per surface (`surfaceOf` the request), and holds a request while
 * its surface has nothing left, until the reading's window ends or the request's signal aborts.
 * `fetch`, `now` and `sleep` stand in for the platform's, as a test does. The platform's `fetch`
 * is looked up on each request.
 */
export const createPacer = ({
    limit,
    fetch = (input, init) => globalThis.fetch(input, init),
    now = Date.now,
    sleep = pause,
}: {
    limit: number;
    fetch?: typeof globalThis.fetch;
    now?: () => number;
    sleep?: (ms: number, signal: AbortSignal | null | undefined) => Promise<void>;
}): Pacer => {
    const last: Record<Surface, Allowance | null> = { write: null, versions: null };

    const allowance = (surface: Surface): Allowance | null => {
        const held = last[surface];

        return held !== null && held.until > now() ? held : null;
    };

    /** Takes one request off `surface`'s allowance, waiting first while none is left. */
    const take = async (surface: Surface, signal: AbortSignal | null | undefined) => {
        for (let held = allowance(surface); held !== null; held = allowance(surface)) {
            if (held.remaining > 0) {
                last[surface] = { ...held, remaining: held.remaining - 1 };

                return;
            }

            await sleep(held.until - now(), signal);
        }
    };

    const paced: typeof globalThis.fetch = async (input, init) => {
        const surface = surfaceOf(input, init);

        if (surface === null) {
            return fetch(input, init);
        }

        await take(surface, init?.signal ?? (input instanceof Request ? input.signal : null));

        const response = await fetch(input, init);
        const remaining = response.headers.get('x-ratelimit-remaining');
        const reset = response.headers.get('x-ratelimit-reset');
        const next = { remaining: Number(remaining), until: now() + Number(reset) * 1000 };

        // A missing or malformed header leaves the last reading in place.
        if (
            remaining !== null &&
            reset !== null &&
            Number.isFinite(next.remaining) &&
            Number.isFinite(next.until)
        ) {
            // Responses to requests sent together arrive in any order, so within one window
            // the lowest count stands.
            const held = allowance(surface);

            if (held === null || next.remaining < held.remaining) {
                last[surface] = next;
            }
        }

        return response;
    };

    return { ...createLane(limit), fetch: paced, allowance };
};

/** The page's one pacer, whose lane its reads run in and whose `fetch` every request takes. */
export const pacer = createPacer({ limit: READ_CONCURRENCY });

/** oda-counts' lane for the conversions of a pick. */
export const pickLane = createLane(PICK_CONCURRENCY);

let client: Client | undefined;

/** The page's anonymous client on the production API, whose requests go through `pacer`'s
 *  `fetch`. DFO serves these reads to DFO pages with no key. Built on first use. */
export const liveClient = (): Client => {
    client ??= new Client({
        apiKey: false,
        attemptTimeout: ATTEMPT_TIMEOUT_MS,
        fetch: pacer.fetch,
    });

    return client;
};

let picking: Client | undefined;

/** `liveClient` without retries, for a reader's pick: a refused or failed request fails the pick at
 *  once and spends one request of the allowance. A version DFO is building needs none, since the
 *  client polls its job whatever `maxRetries` says. */
export const pickClient = (): Client => {
    picking ??= liveClient().withOptions({ maxRetries: 0 });

    return picking;
};
