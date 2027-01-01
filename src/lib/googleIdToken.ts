/**
 * Callers keep and refresh tokens themselves. No `server-only`, DOM or Node dependency, since `node
 * --test` and the browser bundle with apisAuth.ts import it.
 */

export type Fetch = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

export type IdToken = { token: string; expiresAt: number };

export const METADATA_IDENTITY_URL =
    'http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/identity';

const METADATA_TIMEOUT_MS = 5_000;

/**
 * Named so that a log with only the error name tells it apart from a refusal by the service the
 * token was for.
 */
export class IdTokenError extends Error {
    override name = 'IdTokenError';
}

export const expiryMs = (token: string): number | null => {
    const payload = token.split('.')[1];

    if (!payload) {
        return null;
    }

    try {
        const claims: unknown = JSON.parse(atob(payload.replace(/-/g, '+').replace(/_/g, '/')));
        const exp = (claims as { exp?: unknown } | null)?.exp;

        return typeof exp === 'number' ? exp * 1000 : null;
    } catch {
        return null;
    }
};

/**
 * Throws an IdTokenError when the server answers an error, a token without an expiry, or nothing in
 * time.
 */
export const mintIdToken = async (
    audience: string,
    fetchImpl: Fetch = (input, init) => fetch(input, init),
): Promise<IdToken> => {
    const query = new URLSearchParams({ audience, format: 'full' });
    let token: string;

    try {
        const res = await fetchImpl(`${METADATA_IDENTITY_URL}?${query}`, {
            headers: { 'metadata-flavor': 'Google' },
            cache: 'no-store',
            signal: AbortSignal.timeout(METADATA_TIMEOUT_MS),
        });

        if (!res.ok) {
            throw new IdTokenError(`metadata server answered ${res.status}`);
        }

        token = (await res.text()).trim();
    } catch (error) {
        throw error instanceof IdTokenError
            ? error
            : new IdTokenError('metadata server did not answer', { cause: error });
    }

    const expiresAt = expiryMs(token);

    if (expiresAt === null) {
        throw new IdTokenError('metadata server answered a token without an expiry');
    }

    return { token, expiresAt };
};
