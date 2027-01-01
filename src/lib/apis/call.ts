/**
 * Where a module that calls dfo-apis receives a reply. A test run installs an observer
 * (src/lib/test/replyCheck.ts), which reads each reply against the pinned contract, and production
 * installs none. A reply on a path the contract does not declare passes unchecked,
 * save under `/internal/presentation/*`.
 *
 * No DOM or Node dependency, so the browser bundle and `node --test` both import it.
 */

import type { Fetch } from '../googleIdToken.ts';

export type CallObserver = <T>(args: readonly unknown[], send: () => Promise<T>) => Promise<T>;

let observer: CallObserver | null = null;

export const observeCalls = (next: CallObserver | null): void => {
    observer = next;
};

export const apisCall = <A extends readonly unknown[], T>(
    fetchImpl: (...args: A) => Promise<T>,
    ...args: A
): Promise<T> => (observer ? observer(args, () => fetchImpl(...args)) : fetchImpl(...args));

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

export const globalFetch: Fetch = (input, init) => fetch(input, init);
