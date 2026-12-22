import { eq, sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';

import { componentAccountsServed, user } from '../../../db/schema.ts';
import { apisCall } from '../apis/call.ts';
import { asRecord } from '../asRecord.ts';
import { apisServiceFetch, type Fetch } from '../apisAuth.ts';
import { searchApiBase } from '../searchApi.ts';
import { userSubject } from '../tokens/subject.ts';

type ServedDb = Pick<NodePgDatabase, 'select' | 'insert' | 'update'>;

type Operation =
    | { kind: 'delete-account'; userId: string }
    | { kind: 'move-guest'; userId: string; guest: string };

export const componentAccountsEnabled = (): boolean =>
    process.env.V2_COMPONENT_ACCOUNTS_ENABLED === 'true';

export class ComponentAccountError extends Error {
    readonly status: number | undefined;
    /** The `code` of the API's problem document, when it sent one. */
    readonly code: string | undefined;

    constructor(status: number | undefined, code?: string) {
        super('The component account operation did not complete');
        this.name = 'ComponentAccountError';
        this.status = status;
        this.code = code;
    }
}

type SyncOptions = {
    fetchImpl?: Fetch;
    base?: string;
    attempts?: number;
    /** How long one attempt may take. */
    timeoutMs?: number;
};

const codeOf = async (response: Response | undefined): Promise<string | undefined> => {
    const code = asRecord(await response?.json().catch(() => null))?.code;

    return typeof code === 'string' ? code : undefined;
};

/** Both commands resume interrupted work for the same subjects. */
export const syncComponentAccount = async (
    operation: Operation,
    {
        fetchImpl = apisServiceFetch,
        base = searchApiBase(),
        attempts = 3,
        timeoutMs = operation.kind === 'delete-account' ? 30_000 : 5_000,
    }: SyncOptions = {},
): Promise<void> => {
    const body = JSON.stringify({
        user: userSubject(operation.userId),
        ...(operation.kind === 'move-guest' ? { guest: operation.guest } : {}),
    });
    const path = new URL(`/internal/components/${operation.kind}`, base);

    for (let attempt = 1; attempt <= attempts; attempt++) {
        const response = await apisCall(fetchImpl, path.href, {
            method: 'POST',
            body,
            headers: { 'content-type': 'application/json' },
            cache: 'no-store',
            signal: AbortSignal.timeout(timeoutMs),
        }).catch(() => undefined);

        const status = response?.status;

        if (
            !response?.ok &&
            (attempt === attempts || (status !== undefined && status !== 429 && status < 500))
        ) {
            throw new ComponentAccountError(status, await codeOf(response));
        }

        await response?.body?.cancel().catch(() => undefined);

        if (response?.ok) {
            return;
        }

        await new Promise((resolve) => setTimeout(resolve, 100 * attempt));
    }
};

/**
 * Records that this database is served with component accounts on. Idempotent
 * across servers: the first insert keeps the row. `register()`
 * (src/instrumentation.ts) calls it before the server takes a request.
 */
export const recordComponentAccountsServed = async (db: ServedDb): Promise<void> => {
    await db.insert(componentAccountsServed).values({}).onConflictDoNothing();
};

/**
 * Withdraws every component `userId` owns in dfo-apis, before the account is
 * deleted. Asks whenever the database has been served with component accounts
 * on, whatever V2_COMPONENT_ACCOUNTS_ENABLED says now, since the components
 * outlive the setting. A database never served with it on has no components
 * to delete, and its dfo-apis may lack the route, so nothing is asked.
 * Throws when dfo-apis refuses or the record cannot be read. Once dfo-apis
 * confirms, sets `components_deleted_at`, without which the database refuses
 * to delete the `user` row (the `user_components_deleted` trigger).
 */
export const deleteAccountComponents = async (db: ServedDb, userId: string): Promise<void> => {
    if (!componentAccountsEnabled()) {
        const served = await db.select().from(componentAccountsServed).limit(1);

        if (served.length === 0) return;
    }

    await syncComponentAccount({ kind: 'delete-account', userId });
    await db
        .update(user)
        .set({ componentsDeletedAt: sql`now()` })
        .where(eq(user.id, userId));
};
