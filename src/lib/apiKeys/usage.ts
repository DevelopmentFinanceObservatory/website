/**
 * Today's call counts of accounts and their keys, for the account panel and
 * the operator's page.
 *
 * One service counts a keyed call. Off V2_API_KEYS_UPSTREAM_ENABLED it is
 * this site, in `limit_counter` (src/lib/proxy/access). On, the `/v2` gateway
 * hands the key to dfo-apis, which applies the account's limits and the key's
 * cap itself, so its counts are the ones to show. This site keeps counting
 * the `/api/v1` calls either way, against the same limits, so the setting goes
 * on where v1 is gone, and a reset clears both counts.
 *
 * The two treat a refused call differently. Here a call refused by the
 * account's quota is in the account's count, and one refused by a key's cap is
 * in the key's. dfo-apis counts a call it refuses in neither.
 */
import { inArray } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';

import { limitCounter } from '../../../db/schema.ts';
import { apisCall } from '../apis/call.ts';
import { apisServiceFetch, type Fetch } from '../apisAuth.ts';
import { asRecord } from '../asRecord.ts';
import { accountDailyCounterKey, dailyUsage, keyDailyCounterKey } from '../proxy/limitCounter.ts';
import { searchApiBase } from '../searchApi.ts';
import { userSubject } from '../tokens/subject.ts';

export type Counted = { accounts?: string[]; keys?: string[] };

/** The calls of each account and key asked for, by the site's ids. */
export type CallCounts = {
    accounts: ReadonlyMap<string, number>;
    keys: ReadonlyMap<string, number>;
};

export type KeyUsage = {
    /** Today's counts, 0 for an id with none, or null when they cannot be read. */
    read: (asked: Counted) => Promise<CallCounts | null>;
    /** Sets today's counts back to 0. Throws when they cannot be written. */
    reset: (asked: Counted) => Promise<void>;
};

const COUNTS_PATH = '/internal/accounts/key-usage';
const RESET_PATH = '/internal/accounts/reset-key-usage';
const TIMEOUT_MS = 3_000;

/** Whether the `/v2` gateway hands a key to dfo-apis, which then counts its calls. */
export const keysCountedUpstream = (): boolean =>
    process.env.V2_API_KEYS_UPSTREAM_ENABLED === 'true';

/** The counts this site keeps. */
export const localUsage = (db: Pick<NodePgDatabase, 'select' | 'delete'>): KeyUsage => ({
    async read({ accounts = [], keys = [] }) {
        const used = await dailyUsage(db, [
            ...accounts.map(accountDailyCounterKey),
            ...keys.map(keyDailyCounterKey),
        ]);

        return {
            accounts: new Map(
                accounts.map((id) => [id, used.get(accountDailyCounterKey(id)) ?? 0]),
            ),
            keys: new Map(keys.map((id) => [id, used.get(keyDailyCounterKey(id)) ?? 0])),
        };
    },
    async reset({ accounts = [], keys = [] }) {
        await db
            .delete(limitCounter)
            .where(
                inArray(limitCounter.key, [
                    ...accounts.map(accountDailyCounterKey),
                    ...keys.map(keyDailyCounterKey),
                ]),
            );
    },
});

const countOf = (counts: unknown, id: string): number => {
    const count = asRecord(counts)?.[id];

    if (typeof count !== 'number' || !Number.isSafeInteger(count) || count < 0) {
        throw new Error('dfo-apis answered no count for an id it was asked about');
    }

    return count;
};

/** The counts dfo-apis keeps, read as the site's own service account. */
export const upstreamUsage = ({
    fetchImpl = apisServiceFetch,
    base = searchApiBase(),
    log = console.error,
}: {
    fetchImpl?: Fetch;
    base?: string;
    log?: (message: string, error: unknown) => void;
} = {}): KeyUsage => {
    const post = async (path: string, { accounts = [], keys = [] }: Counted): Promise<Response> => {
        const response = await apisCall(fetchImpl, new URL(path, base).href, {
            method: 'POST',
            body: JSON.stringify({ accounts: accounts.map(userSubject), keys }),
            headers: { 'content-type': 'application/json' },
            cache: 'no-store',
            signal: AbortSignal.timeout(TIMEOUT_MS),
        });

        if (!response.ok) {
            await response.body?.cancel().catch(() => undefined);

            throw new Error(`dfo-apis answered ${response.status}`);
        }

        return response;
    };

    return {
        async read(asked) {
            const { accounts = [], keys = [] } = asked;

            if (accounts.length + keys.length === 0) {
                return { accounts: new Map(), keys: new Map() };
            }

            try {
                const body = asRecord(await (await post(COUNTS_PATH, asked)).json());

                return {
                    accounts: new Map(
                        accounts.map((id) => [id, countOf(body?.accounts, userSubject(id))]),
                    ),
                    keys: new Map(keys.map((id) => [id, countOf(body?.keys, id)])),
                };
            } catch (error) {
                log('api keys: the counts could not be read', error);

                return null;
            }
        },
        async reset(asked) {
            await post(RESET_PATH, asked);
        },
    };
};

/** The counts to show and reset under the setting as it stands. */
export const keyUsage = (
    db: Parameters<typeof localUsage>[0],
    upstream: () => KeyUsage = upstreamUsage,
): KeyUsage => {
    const local = localUsage(db);

    if (!keysCountedUpstream()) {
        return local;
    }

    const { read, reset } = upstream();

    return {
        read,
        // dfo-apis first: it is the one more likely to fail, and then neither
        // count has changed.
        async reset(asked) {
            await reset(asked);
            await local.reset(asked);
        },
    };
};
