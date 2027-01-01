import type { TestContext } from 'node:test';

import { METADATA_IDENTITY_URL } from '../googleIdToken.ts';

const base64url = (value: unknown): string =>
    Buffer.from(JSON.stringify(value)).toString('base64url');

export const idToken = (exp: number, claims: Record<string, unknown> = {}): string =>
    `${base64url({ alg: 'RS256' })}.${base64url({ exp, ...claims })}.sig`;

export const SERVICE_TOKEN = idToken(4_102_444_800);

type Fetch = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

type FetchLike = (input: never, init: never) => Promise<Response>;

export function withMetadata(fetchImpl: Fetch): Fetch;
export function withMetadata(fetchImpl: FetchLike): Fetch;
export function withMetadata(fetchImpl: FetchLike): Fetch {
    return async (input, init) =>
        String(input instanceof Request ? input.url : input).startsWith(METADATA_IDENTITY_URL)
            ? new Response(SERVICE_TOKEN)
            : fetchImpl(input as never, init as never);
}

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
