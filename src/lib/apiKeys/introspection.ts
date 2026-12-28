/**
 * What dfo-apis asks this site about an API key sent straight to it
 * (POST /api/internal/api-keys/introspect): which account the key belongs to,
 * and the limits an operator set on the account and the key. dfo-apis checks
 * the key's signed tag itself and sends only the key's SHA-256 hash, the form
 * the `apikey` table stores.
 *
 * The caller proves itself with a Google ID token of a service account in
 * API_KEY_INTROSPECTION_ACCOUNTS, minted for API_KEY_INTROSPECTION_AUDIENCE.
 * With either unset the route answers 404.
 *
 * dfo-apis keeps an answer for 60 s, so this reads the key store on every call
 * and a revoked key stops working within that time. A store that cannot be
 * read answers 503, never `known: false`, which would refuse a good key. With
 * keys switched off (API_KEYS_ENABLED) no key is known. An answer records the
 * key's last use (keyVerifier).
 *
 * Neither the hash nor the token is logged.
 *
 * Its dependencies are passed in, so `node --test` can load it.
 */
import type { KeyVerdict } from '../proxy/keyVerifier.ts';
import type { ServiceCaller } from '../googleServiceToken.ts';

/** The answer dfo-apis reads (KeyedAccount in its src/dfo_apis/v2/api_keys.py). */
export type Introspection =
    | { known: false }
    | {
          known: true;
          key_id: string;
          account: string;
          // The account's own calls a minute and a UTC day, and the key's own
          // calls a UTC day. Absent when an operator set none.
          rate_limit?: number;
          daily_limit?: number;
          key_daily_limit?: number;
      };

export type IntrospectionSettings = { audience: string; accounts: ReadonlySet<string> };

/** The settings in `env`, or null when the route is not configured. */
export const introspectionSettings = (
    env: Record<string, string | undefined>,
): IntrospectionSettings | null => {
    const audience = env.API_KEY_INTROSPECTION_AUDIENCE?.trim();
    const accounts = new Set(
        (env.API_KEY_INTROSPECTION_ACCOUNTS ?? '')
            .split(',')
            .map((account) => account.trim())
            .filter(Boolean),
    );

    return audience && accounts.size > 0 ? { audience, accounts } : null;
};

export type IntrospectionDeps = {
    settings: () => IntrospectionSettings | null;
    verifyCaller: (
        authorization: string | null,
        settings: IntrospectionSettings,
    ) => Promise<ServiceCaller>;
    keysEnabled: () => boolean;
    lookup: (hash: string) => Promise<KeyVerdict>;
    /** The subject dfo-apis knows an account by (src/lib/tokens/subject). */
    subject: (accountId: string) => string;
};

// A SHA-256 digest in base64url without padding, as the plugin stores a key.
const HASH = /^[\w-]{43}$/;
const MAX_BODY_BYTES = 1_024;

const answer = (body: Introspection | { error: string }, status = 200): Response =>
    Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

const readHash = async (request: Request): Promise<string | null> => {
    const text = await request.text();

    if (text.length > MAX_BODY_BYTES) {
        return null;
    }

    try {
        const body: unknown = JSON.parse(text);
        const hash = typeof body === 'object' && body !== null && 'hash' in body ? body.hash : null;

        return typeof hash === 'string' && HASH.test(hash) ? hash : null;
    } catch {
        return null;
    }
};

export const createIntrospection =
    ({ settings, verifyCaller, keysEnabled, lookup, subject }: IntrospectionDeps) =>
    async (request: Request): Promise<Response> => {
        const configured = settings();

        if (!configured) {
            return answer({ error: 'not_found' }, 404);
        }

        const caller = await verifyCaller(request.headers.get('authorization'), configured);

        if (caller !== 'allowed') {
            return caller === 'refused'
                ? answer({ error: 'unauthenticated' }, 401)
                : answer({ error: 'unavailable' }, 503);
        }

        const hash = await readHash(request);

        if (!hash) {
            return answer({ error: 'request_invalid' }, 400);
        }

        if (!keysEnabled()) {
            return answer({ known: false });
        }

        const verdict = await lookup(hash);

        if (verdict.kind === 'unavailable') {
            return answer({ error: 'unavailable' }, 503);
        }

        if (verdict.kind === 'invalid') {
            return answer({ known: false });
        }

        return answer({
            known: true,
            key_id: verdict.keyId,
            account: subject(verdict.accountId),
            ...(verdict.rateLimit !== null && { rate_limit: verdict.rateLimit }),
            ...(verdict.accountDailyLimit !== null && { daily_limit: verdict.accountDailyLimit }),
            ...(verdict.dailyLimit !== null && { key_daily_limit: verdict.dailyLimit }),
        });
    };
