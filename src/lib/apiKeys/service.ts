/**
 * What the API key screens do with keys. The plugin's HTTP endpoints for keys stay closed, so this
 * is the only way in.
 *
 * A user's keys are listed and deleted on the request's session, so the plugin decides which keys
 * are whose. The plugin refuses a create with a session unless every server-only field is unset, so
 * a create passes the user id. The operator functions query the plugin's table, because the plugin
 * offers other accounts' keys to nobody.
 *
 * Rules:
 *   - the prefix, expiry, metadata, permissions and limits never come from a request
 *   - revoking deletes the row, since a disabled key could be switched back on
 *   - only a key's hash is stored, and neither the key nor the hash is logged
 */
import { and, asc, count, desc, eq, ilike, inArray, isNull, or, sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';

import { apikey, user } from '../../../db/schema.ts';
import { API_KEY_PREFIX, API_KEY_TAIL_LENGTH } from '../auth/apiKeyOptions.ts';
import { likeContaining } from '../likePattern.ts';
import { parseLabel } from './settings.ts';
import type { KeyUsage } from './usage.ts';

export type KeyAuth = {
    api: {
        createApiKey(args: {
            body: { userId: string; name?: string; prefix?: string };
        }): Promise<{ id: string; key: string }>;
        listApiKeys(args: {
            headers: Headers;
            query?: { sortBy?: string; sortDirection?: 'asc' | 'desc' };
        }): Promise<{ apiKeys: PluginKey[] }>;
        deleteApiKey(args: { headers: Headers; body: { keyId: string } }): Promise<unknown>;
    };
    $context: PromiseLike<{
        internalAdapter: {
            updateUser(
                id: string,
                data: { apiRateLimit: number | null } | { apiDailyLimit: number | null },
            ): Promise<unknown>;
        };
    }>;
};

type PluginKey = {
    id: string;
    name: string | null;
    start: string | null;
    createdAt: Date;
    lastRequest: Date | null;
};

export type Owner = { userId: string; headers: Headers };

export type ResetResult = 'reset' | 'no_such_account' | 'failed';

export type DeleteResult = 'deleted' | 'not_found' | 'signed_out';

export type KeyDb = Pick<NodePgDatabase, 'select' | 'insert' | 'update' | 'delete'>;

export type KeyServiceOptions = {
    auth: KeyAuth;
    db: KeyDb;
    /** Read per call, as the settings below are, so a change needs no restart. */
    maxPerAccount: () => number;
    defaultDailyLimit: () => number;
    defaultRateLimit: () => number;
    canMint: () => boolean;
    usage: () => KeyUsage;
    log?: (line: Record<string, unknown>) => void;
};

export type OwnKey = {
    id: string;
    name: string | null;
    start: string | null;
    tail: string | null;
    createdAt: Date;
    // Recorded on a cache miss of the proxy, so up to about a minute behind the last call.
    lastRequest: Date | null;
    dailyCap: number | null;
    // Null when the key has no cap, and when the count cannot be read.
    capUsedToday: number | null;
};

export type AccountQuota = {
    rateLimit: number;
    dailyLimit: number;
    customDailyLimit: number | null;
    usedToday: number | null;
};

export type AdminKey = OwnKey & {
    ownerId: string;
    ownerEmail: string;
    accountLimit: number | null;
};

export type CreateResult =
    | { ok: true; id: string; key: string }
    | {
          ok: false;
          reason:
              | 'label_invalid'
              | 'name_taken'
              | 'cap_reached'
              | 'no_such_account'
              | 'keys_unavailable';
      };

export type AdminUser = {
    id: string;
    email: string;
    emailVerified: boolean;
    name: string | null;
    createdAt: Date;
    activeKeys: number;
    accountLimit: number | null;
    accountDailyLimit: number | null;
};

export const defaultLog = (line: Record<string, unknown>): void => {
    console.log(JSON.stringify({ severity: 'INFO', ...line }));
};

const ownKeyColumns = {
    id: apikey.id,
    name: apikey.name,
    start: apikey.start,
    createdAt: apikey.createdAt,
    lastRequest: apikey.lastRequest,
};

const ADMIN_LIST_LIMIT = 500;

const ADMIN_USERS_DEFAULT_LIMIT = 50;
const ADMIN_USERS_MAX_LIMIT = 500;

const ownLimit = (value: number | null): number | null =>
    typeof value === 'number' && Number.isSafeInteger(value) && value >= 1 ? value : null;

const statusOf = (error: unknown): number | undefined => {
    const status = (error as { statusCode?: unknown } | null)?.statusCode;

    return typeof status === 'number' ? status : undefined;
};

export const createKeyService = ({
    auth,
    db,
    maxPerAccount,
    defaultDailyLimit,
    defaultRateLimit,
    canMint,
    usage,
    log = defaultLog,
}: KeyServiceOptions) => {
    const mint = async (userId: string, label: string | null) => {
        // Passed although it is the plugin's default, so no later change to the plugin options can
        // open it to a request.
        const created = await auth.api.createApiKey({
            body: { userId, name: label ?? undefined, prefix: API_KEY_PREFIX },
        });

        await db
            .update(apikey)
            .set({ tail: created.key.slice(-API_KEY_TAIL_LENGTH) })
            .where(eq(apikey.id, created.id));

        return created;
    };

    const userIdByEmail = async (email: string): Promise<string | null> => {
        const [row] = await db
            .select({ id: user.id })
            .from(user)
            .where(sql`lower(${user.email}) = lower(${email.trim()})`)
            .limit(1);

        return row?.id ?? null;
    };

    const nameTaken = async (accountId: string, name: string): Promise<boolean> => {
        const [row] = await db
            .select({ id: apikey.id })
            .from(apikey)
            .where(
                and(eq(apikey.referenceId, accountId), sql`lower(${apikey.name}) = lower(${name})`),
            )
            .limit(1);

        return row !== undefined;
    };

    // Creates in parallel can all pass `nameTaken`, so after the insert the oldest key of each name
    // stands and a newer `keyId` is taken back. True when it was.
    const takeBackDuplicate = async (
        accountId: string,
        keyId: string,
        name: string,
    ): Promise<boolean> => {
        const [first] = await db
            .select({ id: apikey.id })
            .from(apikey)
            .where(
                and(eq(apikey.referenceId, accountId), sql`lower(${apikey.name}) = lower(${name})`),
            )
            .orderBy(asc(apikey.createdAt), asc(apikey.id))
            .limit(1);

        if (!first || first.id === keyId) {
            return false;
        }

        await db.delete(apikey).where(and(eq(apikey.id, keyId), eq(apikey.referenceId, accountId)));

        return true;
    };

    const withCaps = async <T extends { id: string }>(
        keys: T[],
    ): Promise<
        (T & { tail: string | null; dailyCap: number | null; capUsedToday: number | null })[]
    > => {
        if (keys.length === 0) {
            return [];
        }

        const ids = keys.map(({ id }) => id);
        const [limits, used] = await Promise.all([
            db
                .select({ id: apikey.id, custom: apikey.dailyLimit, tail: apikey.tail })
                .from(apikey)
                .where(inArray(apikey.id, ids)),
            usage().read({ keys: ids }),
        ]);
        const caps = new Map(limits.map(({ id, custom }) => [id, ownLimit(custom)]));
        const tails = new Map(limits.map(({ id, tail }) => [id, tail]));

        return keys.map((key) => {
            const cap = caps.get(key.id) ?? null;

            return {
                ...key,
                tail: tails.get(key.id) ?? null,
                dailyCap: cap,
                capUsedToday: cap === null ? null : (used?.keys.get(key.id) ?? null),
            };
        });
    };

    const quotaOf = async (userId: string): Promise<AccountQuota> => {
        const [[row], used] = await Promise.all([
            db
                .select({ custom: user.apiDailyLimit, rate: user.apiRateLimit })
                .from(user)
                .where(eq(user.id, userId))
                .limit(1),
            usage().read({ accounts: [userId] }),
        ]);
        const own = ownLimit(row?.custom ?? null);

        return {
            rateLimit: ownLimit(row?.rate ?? null) ?? defaultRateLimit(),
            dailyLimit: own ?? defaultDailyLimit(),
            customDailyLimit: own,
            usedToday: used?.accounts.get(userId) ?? null,
        };
    };

    return {
        async listOwn({ headers }: Owner): Promise<OwnKey[]> {
            const { apiKeys } = await auth.api.listApiKeys({
                headers,
                query: { sortBy: 'createdAt', sortDirection: 'desc' },
            });

            return withCaps(
                apiKeys.map(({ id, name, start, createdAt, lastRequest }) => ({
                    id,
                    name,
                    start,
                    createdAt: new Date(createdAt),
                    lastRequest: lastRequest ? new Date(lastRequest) : null,
                })),
            );
        },

        async createOwn(userId: string, label: unknown): Promise<CreateResult> {
            if (!canMint()) {
                return { ok: false, reason: 'keys_unavailable' };
            }

            const name = parseLabel(label);

            if (!name) {
                return { ok: false, reason: 'label_invalid' };
            }

            if (await nameTaken(userId, name)) {
                return { ok: false, reason: 'name_taken' };
            }

            const [held] = await db
                .select({ n: count() })
                .from(apikey)
                .where(eq(apikey.referenceId, userId));

            if ((held?.n ?? 0) >= maxPerAccount()) {
                return { ok: false, reason: 'cap_reached' };
            }

            const created = await mint(userId, name);

            // Creates in parallel can all pass the count, so the account's oldest `max` keys stand
            // and a new key past them is taken back. A lock would not do, because the plugin's
            // insert takes a second connection from the same pool.
            const max = maxPerAccount();
            const standing = await db
                .select({ id: apikey.id })
                .from(apikey)
                .where(eq(apikey.referenceId, userId))
                .orderBy(asc(apikey.createdAt), asc(apikey.id))
                .limit(max);

            if (!standing.some(({ id }) => id === created.id)) {
                await db
                    .delete(apikey)
                    .where(and(eq(apikey.id, created.id), eq(apikey.referenceId, userId)));

                return { ok: false, reason: 'cap_reached' };
            }

            if (await takeBackDuplicate(userId, created.id, name)) {
                return { ok: false, reason: 'name_taken' };
            }

            log({ message: 'api key created', by: 'owner', keyId: created.id, accountId: userId });

            return { ok: true, id: created.id, key: created.key };
        },

        /** The plugin finds the key only under its owner and refuses a banned user. */
        async deleteOwn({ userId, headers }: Owner, keyId: string): Promise<DeleteResult> {
            try {
                await auth.api.deleteApiKey({ headers, body: { keyId } });
            } catch (error) {
                const status = statusOf(error);

                if (status === 404) {
                    return 'not_found';
                }

                if (status === 401) {
                    return 'signed_out';
                }

                throw error;
            }

            log({ message: 'api key deleted', by: 'owner', keyId, accountId: userId });

            return 'deleted';
        },

        accountQuota: quotaOf,

        // The caller of each `admin` function has passed the admin gate. None checks it here.
        async adminList(email?: string): Promise<AdminKey[]> {
            const needle = email?.trim();
            const rows = await db
                .select({
                    ...ownKeyColumns,
                    ownerId: user.id,
                    ownerEmail: user.email,
                    accountLimit: user.apiRateLimit,
                })
                .from(apikey)
                .innerJoin(user, eq(user.id, apikey.referenceId))
                .where(needle ? ilike(user.email, likeContaining(needle)) : undefined)
                .orderBy(desc(apikey.createdAt))
                .limit(ADMIN_LIST_LIMIT);

            return withCaps(rows);
        },

        async adminListUsers({
            query,
            offset = 0,
            limit = ADMIN_USERS_DEFAULT_LIMIT,
        }: {
            query?: string;
            offset?: number;
            limit?: number;
        } = {}): Promise<{ total: number; matched: number; users: AdminUser[] }> {
            const needle = query?.trim();
            const where = needle ? ilike(user.email, likeContaining(needle)) : undefined;
            const [[all], [found], page] = await Promise.all([
                db.select({ n: count() }).from(user),
                db.select({ n: count() }).from(user).where(where),
                db
                    .select({
                        id: user.id,
                        email: user.email,
                        emailVerified: user.emailVerified,
                        name: user.name,
                        createdAt: user.createdAt,
                        accountLimit: user.apiRateLimit,
                        accountDailyLimit: user.apiDailyLimit,
                    })
                    .from(user)
                    .where(where)
                    .orderBy(desc(user.createdAt), desc(user.id))
                    .offset(Math.max(0, Math.trunc(offset)))
                    .limit(Math.min(ADMIN_USERS_MAX_LIMIT, Math.max(1, Math.trunc(limit)))),
            ]);
            const active =
                page.length === 0
                    ? []
                    : await db
                          .select({ accountId: apikey.referenceId, n: count() })
                          .from(apikey)
                          .where(
                              and(
                                  inArray(
                                      apikey.referenceId,
                                      page.map(({ id }) => id),
                                  ),
                                  or(isNull(apikey.enabled), eq(apikey.enabled, true)),
                                  or(isNull(apikey.expiresAt), sql`${apikey.expiresAt} > now()`),
                              ),
                          )
                          .groupBy(apikey.referenceId);
            const keys = new Map(active.map(({ accountId, n }) => [accountId, n]));

            return {
                total: all?.n ?? 0,
                matched: found?.n ?? 0,
                users: page.map((row) => ({ ...row, activeKeys: keys.get(row.id) ?? 0 })),
            };
        },

        async adminUserKeys(userId: string): Promise<AdminKey[]> {
            const rows = await db
                .select({
                    ...ownKeyColumns,
                    ownerId: user.id,
                    ownerEmail: user.email,
                    accountLimit: user.apiRateLimit,
                })
                .from(apikey)
                .innerJoin(user, eq(user.id, apikey.referenceId))
                .where(eq(apikey.referenceId, userId))
                .orderBy(desc(apikey.createdAt), desc(apikey.id))
                .limit(ADMIN_LIST_LIMIT);

            return withCaps(rows);
        },

        async adminCreate(actor: string, email: string, label: unknown): Promise<CreateResult> {
            if (!canMint()) {
                return { ok: false, reason: 'keys_unavailable' };
            }

            const name = parseLabel(label);

            if (!name) {
                return { ok: false, reason: 'label_invalid' };
            }

            const accountId = await userIdByEmail(email);

            if (!accountId) {
                return { ok: false, reason: 'no_such_account' };
            }

            if (await nameTaken(accountId, name)) {
                return { ok: false, reason: 'name_taken' };
            }

            const created = await mint(accountId, name);

            if (await takeBackDuplicate(accountId, created.id, name)) {
                return { ok: false, reason: 'name_taken' };
            }

            log({
                message: 'api key admin',
                action: 'create',
                actor,
                keyId: created.id,
                accountId,
            });

            return { ok: true, id: created.id, key: created.key };
        },

        async adminDelete(actor: string, keyId: string): Promise<boolean> {
            const gone = await db
                .delete(apikey)
                .where(eq(apikey.id, keyId))
                .returning({ id: apikey.id, accountId: apikey.referenceId });

            if (gone.length === 0) {
                return false;
            }

            log({
                message: 'api key admin',
                action: 'delete',
                actor,
                keyId,
                accountId: gone[0]!.accountId,
            });

            return true;
        },

        /** Null clears the cap. The proxy's key cache keeps the old one for up to a minute. */
        async adminSetKeyDailyLimit(
            actor: string,
            keyId: string,
            limit: number | null,
        ): Promise<boolean> {
            const [row] = await db
                .update(apikey)
                .set({ dailyLimit: limit, updatedAt: new Date() })
                .where(eq(apikey.id, keyId))
                .returning({ accountId: apikey.referenceId });

            if (!row) {
                return false;
            }

            log({
                message: 'api key admin',
                action: limit === null ? 'clear-daily-limit' : 'set-daily-limit',
                actor,
                keyId,
                accountId: row.accountId,
                limit,
            });

            return true;
        },

        async adminResetUsage(actor: string, userId: string): Promise<ResetResult> {
            const [row] = await db
                .select({ id: user.id })
                .from(user)
                .where(eq(user.id, userId))
                .limit(1);

            if (!row) {
                return 'no_such_account';
            }

            const keys = await db
                .select({ id: apikey.id })
                .from(apikey)
                .where(eq(apikey.referenceId, userId));

            try {
                await usage().reset({ accounts: [userId], keys: keys.map(({ id }) => id) });
            } catch (error) {
                console.error('api keys: the counts could not be reset', error);

                return 'failed';
            }

            log({ message: 'api key admin', action: 'reset-usage', actor, accountId: userId });

            return 'reset';
        },

        /**
         * Null restores the default. The proxy's key cache keeps the old quota for up to a minute.
         */
        async adminSetDailyLimit(
            actor: string,
            email: string,
            limit: number | null,
        ): Promise<boolean> {
            const accountId = await userIdByEmail(email);

            if (!accountId) {
                return false;
            }

            const context = await auth.$context;

            await context.internalAdapter.updateUser(accountId, { apiDailyLimit: limit });
            log({
                message: 'api key admin',
                action: limit === null ? 'clear-daily-quota' : 'set-daily-quota',
                actor,
                accountId,
                limit,
            });

            return true;
        },

        /**
         * Null restores the default. The proxy's key cache keeps the old limit for up to a minute.
         */
        async adminSetLimit(actor: string, email: string, limit: number | null): Promise<boolean> {
            const accountId = await userIdByEmail(email);

            if (!accountId) {
                return false;
            }

            const context = await auth.$context;

            await context.internalAdapter.updateUser(accountId, { apiRateLimit: limit });
            log({
                message: 'api key admin',
                action: limit === null ? 'clear-limit' : 'set-limit',
                actor,
                accountId,
                limit,
            });

            return true;
        },
    };
};

export type KeyService = ReturnType<typeof createKeyService>;
