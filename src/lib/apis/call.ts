/**
 * Where a module that calls dfo-apis receives a reply.
 *
 * `apisCall` calls the fetch a module was given and returns its reply as it came. A test run
 * installs an observer (src/lib/test/replyCheck.ts), which reads each reply against the pinned
 * contract, whatever built it. The fetch wrappers (apisAuth.ts, datasetsFetch.ts) send through it
 * too, so each retried attempt and each redirect hop is read. Production installs none. The
 * `dfo/apis-call` lint rule (scripts/eslint/apisCall.mjs) refuses a direct call of a fetch.
 *
 * A reply on a path outside the contract passes unchecked, though it comes through here: the v1
 * `/api/*` routes, `/internal/components/*` (auth/componentAccounts.ts), and any path under `/v` or
 * `/internal` that the contract does not declare, save `/internal/presentation/*`.
 *
 * No DOM or Node dependency, so the browser bundle and `node --test` both import it.
 */

import type { Fetch } from '../googleIdToken.ts';

/** Makes one call by `send`, and sees its arguments and its reply before the caller does. A throw
 *  rejects the call. */
export type CallObserver = <T>(args: readonly unknown[], send: () => Promise<T>) => Promise<T>;

let observer: CallObserver | null = null;

/** Installs `next` for every later call, or removes the observer. For the test setup only. */
export const observeCalls = (next: CallObserver | null): void => {
    observer = next;
};

/** `fetchImpl(...args)`, made through the observer when one is installed. */
export const apisCall = <A extends readonly unknown[], T>(
    fetchImpl: (...args: A) => Promise<T>,
    ...args: A
): Promise<T> => (observer ? observer(args, () => fetchImpl(...args)) : fetchImpl(...args));

/** `fetchImpl` with the end caller named on every call's headers by `nameCaller`
 *  (endCallerOf in src/lib/search/versionShare.ts). */
export const namingCaller =
    <I extends string | URL>(
        fetchImpl: (input: I, init?: RequestInit) => Promise<Response>,
        nameCaller: (headers: Headers) => void,
    ) =>
    (input: I, init?: RequestInit): Promise<Response> => {
        const headers = new Headers(init?.headers);

        nameCaller(headers);

        return apisCall(fetchImpl, input, { ...init, headers });
    };

/** The global `fetch`, read at call time: the default a module takes for an injected fetch. */
export const globalFetch: Fetch = (input, init) => fetch(input, init);
