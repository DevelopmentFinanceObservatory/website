/**
 * Today's call counts of accounts and their keys, for the account panel and
 * the operator's page.
 *
 * dfo-apis counts a keyed `/v2` call: the gateway hands it the key, and it
 * applies the account's limits and the key's cap itself, so its counts are the
 * ones to show. It counts a call it refuses in neither. This site holds the
 * few keyed calls it counts itself (`/openapi.json`, `/codes`, and a
 * Studio card's data, src/lib/proxy/access) to the same limits on counters of
 * its own, which are not shown and which a reset clears as well.
 */
import { inArray } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';

import { limitCounter } from '../../../db/schema.ts';
import { apisCall } from '../apis/call.ts';
import { apisServiceFetch, type Fetch } from '../apisAuth.ts';
import { asRecord } from '../asRecord.ts';
import { accountDailyCounterKey, keyDailyCounterKey } from '../proxy/limitCounter.ts';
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

/** The counts to show, and the reset of every count that holds a caller. */
export const keyUsage = (
    db: Pick<NodePgDatabase, 'delete'>,
    { read, reset }: KeyUsage = upstreamUsage(),
): KeyUsage => ({
    read,
    // dfo-apis first: it is the one more likely to fail, and then neither
    // count has changed.
    async reset(asked) {
        await reset(asked);

        const counters = [
            ...(asked.accounts ?? []).map(accountDailyCounterKey),
            ...(asked.keys ?? []).map(keyDailyCounterKey),
        ];

        await db.delete(limitCounter).where(inArray(limitCounter.key, counters));
    },
});
