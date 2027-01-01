import { defaultKeyHasher } from '@better-auth/api-key';
import { eq } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';

import { apikey, user } from '../../../db/schema.ts';
import { boundedCache } from '../boundedCache.ts';
import { hasKeyPrefix } from './apiKey.ts';

/**
 * Looks an API key up for the platform proxy. The `@better-auth/api-key` plugin's `verifyApiKey` is
 * not used: it writes to the key's row on every call and reports a database outage as an invalid
 * key. This reads the row itself by the plugin's hash of the key, and checks `enabled` and
 * `expires_at`. On `unavailable` the proxy fails open.
 *
 * A valid verdict is cached for CACHE_VALID_MS from the read, never extended and never past the
 * key's expiry, so a key deleted or a limit lowered takes effect within that time even while the
 * store is down. An unavailable answer is not cached.
 *
 * Neither the key nor its hash leaves this module, and a failed read or write logs only its error
 * code.
 *
 * A lookup of a valid key also sets `apikey.last_request`, which the key pages show as "last used".
 * Only a cache miss writes it, to keep writes off the request path, so the time shown is up to a
 * cache lifetime old.
 */
export type KeyVerdict =
    | {
          kind: 'valid';
          // The plugin's `apikey.id`, the public name of the key in logs.
          keyId: string;
          accountId: string;
          rateLimit: number | null;
          accountDailyLimit: number | null;
          dailyLimit: number | null;
          expiresAt: Date | null;
      }
    | { kind: 'invalid' }
    | { kind: 'unavailable' };

export type ValidKey = Extract<KeyVerdict, { kind: 'valid' }>;

export const CACHE_VALID_MS = 60_000;
export const CACHE_INVALID_MS = 30_000;
const CACHE_MAX_ENTRIES = 5_000;

/**
 * From API_KEY_CACHE_S. 0 turns the cache off, and anything but a whole number keeps the defaults.
 */
export const cacheLifetimes = (
    value: string | undefined,
): { validMs: number; invalidMs: number } => {
    const seconds = value?.trim() ? Number(value) : NaN;

    if (!Number.isInteger(seconds) || seconds < 0) {
        return { validMs: CACHE_VALID_MS, invalidMs: CACHE_INVALID_MS };
    }

    return {
        validMs: seconds * 1000,
        invalidMs: Math.min(seconds * 1000, CACHE_INVALID_MS),
    };
};

export type KeyDb = Pick<NodePgDatabase, 'select' | 'update'>;

type Row = {
    id: string;
    referenceId: string;
    enabled: boolean | null;
    expiresAt: Date | null;
    apiRateLimit: number | null;
    apiDailyLimit: number | null;
    dailyLimit: number | null;
};

/** A code and nothing more: the first `code` down the cause chain, else the error's name. */
export const errorCode = (error: unknown): string => {
    for (let e: unknown = error, depth = 0; e && depth < 5; depth += 1) {
        const code = (e as { code?: unknown }).code;

        if (typeof code === 'string' && code) {
            return code;
        }

        e = (e as { cause?: unknown }).cause;
    }

    return error instanceof Error ? error.name : typeof error;
};

const ownLimit = (value: number | null): number | null =>
    typeof value === 'number' && Number.isSafeInteger(value) && value >= 1 ? value : null;

export type KeyVerifier = {
    verify(key: string): Promise<KeyVerdict>;
    cachedValid(key: string): Promise<ValidKey | undefined>;
    cacheSize(): number;
};

export type KeyStore = KeyVerifier & {
    /**
     * Never from the cache, whose age would add to the time dfo-apis keeps a revoked key working.
     */
    lookup(hash: string): Promise<KeyVerdict>;
};

export const createKeyVerifier = (
    db: KeyDb,
    {
        now = Date.now,
        validMs = CACHE_VALID_MS,
        invalidMs = CACHE_INVALID_MS,
        maxEntries = CACHE_MAX_ENTRIES,
        log = (message, code) => console.warn(message, { code }),
    }: {
        now?: () => number;
        validMs?: number;
        invalidMs?: number;
        maxEntries?: number;
        log?: (message: string, code: string) => void;
    } = {},
): KeyStore => {
    // Apart, so a flood of made-up keys cannot push real ones out.
    const valid = boundedCache<KeyVerdict>(maxEntries, now);
    const invalid = boundedCache<KeyVerdict>(maxEntries, now);
    // One read per hash at a time: callers arriving during it share it.
    const reading = new Map<string, Promise<KeyVerdict>>();

    // Never throws, and nothing waits on it.
    const touch = (keyId: string): void => {
        void (async () => {
            try {
                await db
                    .update(apikey)
                    .set({ lastRequest: new Date(now()) })
                    .where(eq(apikey.id, keyId));
            } catch (error) {
                log('api key last use not recorded', errorCode(error));
            }
        })();
    };

    const read = async (hash: string): Promise<KeyVerdict> => {
        let rows: Row[];

        try {
            rows = await db
                .select({
                    id: apikey.id,
                    referenceId: apikey.referenceId,
                    enabled: apikey.enabled,
                    expiresAt: apikey.expiresAt,
                    apiRateLimit: user.apiRateLimit,
                    apiDailyLimit: user.apiDailyLimit,
                    dailyLimit: apikey.dailyLimit,
                })
                .from(apikey)
                .innerJoin(user, eq(user.id, apikey.referenceId))
                .where(eq(apikey.key, hash))
                .limit(1);
        } catch (error) {
            log('api key store unavailable, treating the call as anonymous', errorCode(error));

            return { kind: 'unavailable' };
        }

        const row = rows[0];
        const at = now();

        if (!row || row.enabled === false || (row.expiresAt && row.expiresAt.getTime() <= at)) {
            invalid.set(hash, { kind: 'invalid' }, at + invalidMs);

            return { kind: 'invalid' };
        }

        const verdict: ValidKey = {
            kind: 'valid',
            keyId: row.id,
            accountId: row.referenceId,
            rateLimit: ownLimit(row.apiRateLimit),
            accountDailyLimit: ownLimit(row.apiDailyLimit),
            dailyLimit: ownLimit(row.dailyLimit),
            expiresAt: row.expiresAt,
        };

        valid.set(hash, verdict, Math.min(at + validMs, row.expiresAt?.getTime() ?? Infinity));
        touch(row.id);

        return verdict;
    };

    const cached = (hash: string): KeyVerdict | undefined => valid.get(hash) ?? invalid.get(hash);

    return {
        cacheSize: () => valid.size() + invalid.size(),
        async cachedValid(key) {
            if (!hasKeyPrefix(key)) {
                return undefined;
            }

            const verdict = valid.get(await defaultKeyHasher(key));

            return verdict?.kind === 'valid' ? verdict : undefined;
        },
        lookup: read,
        async verify(key) {
            // No key of ours has another shape, so there is nothing to look up.
            if (!hasKeyPrefix(key)) {
                return { kind: 'invalid' };
            }

            const hash = await defaultKeyHasher(key);
            const known = cached(hash);

            if (known) {
                return known;
            }

            let pending = reading.get(hash);

            if (!pending) {
                pending = read(hash).finally(() => reading.delete(hash));
                reading.set(hash, pending);
            }

            return pending;
        },
    };
};
