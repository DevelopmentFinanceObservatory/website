/** A Cloud Run service's identity for tests that watch the global `fetch`. */
import type { TestContext } from 'node:test';

import { METADATA_IDENTITY_URL } from '../googleIdToken.ts';

const base64url = (value: unknown): string =>
    Buffer.from(JSON.stringify(value)).toString('base64url');

/** An unsigned ID token that expires at `exp`, in seconds. */
export const idToken = (exp: number, claims: Record<string, unknown> = {}): string =>
    `${base64url({ alg: 'RS256' })}.${base64url({ exp, ...claims })}.sig`;

/** The token the metadata double answers, valid past any test's clock. */
export const SERVICE_TOKEN = idToken(4_102_444_800);

type Fetch = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

/** A double that narrows what it is called with, such as to URL strings. */
type FetchLike = (input: never, init: never) => Promise<Response>;

/** `fetchImpl` behind a metadata server that mints SERVICE_TOKEN. */
export function withMetadata(fetchImpl: Fetch): Fetch;
export function withMetadata(fetchImpl: FetchLike): Fetch;
export function withMetadata(fetchImpl: FetchLike): Fetch {
    return async (input, init) =>
        String(input instanceof Request ? input.url : input).startsWith(METADATA_IDENTITY_URL)
            ? new Response(SERVICE_TOKEN)
            : fetchImpl(input as never, init as never);
}

/** Sets each variable of `values`, an undefined one removed, until the test ends. */
export const setEnv = (
    t: Pick<TestContext, 'after'>,
    values: Record<string, string | undefined>,
): void => {
    for (const [name, value] of Object.entries(values)) {
        const before = process.env[name];

        t.after(() => {
            if (before === undefined) delete process.env[name];
            else process.env[name] = before;
        });
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
    }
};
