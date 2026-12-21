/**
 * Where a module that reads dfo-apis' `/v2`, `/v` and `/internal` routes receives a reply.
 *
 * `apisCall` calls the fetch a module was given and returns its reply as it came. A test run
 * installs an observer (src/lib/test/replyCheck.ts), which reads each reply against the pinned
 * contract, whatever built it. The fetch wrappers (apisAuth.ts, datasetsFetch.ts) send through it
 * too, so each retried attempt and each redirect hop is read. Production installs none. The `dfo/apis-call` lint rule
 * (eslint.config.mjs) refuses a direct call of a fetch in those modules.
 *
 * No DOM or Node dependency, so the browser bundle and `node --test` both import it.
 */

import type { Fetch } from '../googleIdToken.ts';

/** Sees one call's arguments and its reply before the caller does. A throw rejects the call. */
export type CallObserver = (args: readonly unknown[], reply: unknown) => void | Promise<void>;

let observer: CallObserver | null = null;

/** Installs `next` for every later call, or removes the observer. For the test setup only. */
export const observeCalls = (next: CallObserver | null): void => {
    observer = next;
};

const observed = async <T>(
    see: CallObserver,
    args: readonly unknown[],
    pending: Promise<T>,
): Promise<T> => {
    const reply = await pending;

    await see(args, reply);

    return reply;
};

/** `fetchImpl(...args)`, with its reply shown to the observer when one is installed. */
export const apisCall = <A extends readonly unknown[], T>(
    fetchImpl: (...args: A) => Promise<T>,
    ...args: A
): Promise<T> => {
    const pending = fetchImpl(...args);

    return observer ? observed(observer, args, pending) : pending;
};

/** The global `fetch`, read at call time: the default a module takes for an injected fetch. */
export const globalFetch: Fetch = (input, init) => fetch(input, init);
