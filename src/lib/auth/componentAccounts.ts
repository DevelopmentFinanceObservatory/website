import { and, eq, inArray, sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';

import { componentAccountsServed, guestMove, user } from '../../../db/schema.ts';
import { apisCall } from '../apis/call.ts';
import { asRecord } from '../asRecord.ts';
import { apisServiceFetch, type Fetch } from '../apisAuth.ts';
import { searchApiBase } from '../searchApi.ts';
import { userSubject } from '../tokens/subject.ts';

export type ServedDb = Pick<NodePgDatabase, 'select' | 'insert' | 'update' | 'delete'>;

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

export type SyncOptions = {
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

// The API's codes that end a move early: the account or the guest is inactive
// for good. Any other answer can come from a fault on the service's side, such
// as a 403 for a missing grant or a 404 for a route that is not mounted.
const PERMANENT_CODES: ReadonlySet<string> = new Set(['subject_inactive']);

// The moves asked for at once.
const MOVE_BATCH = 20;

/**
 * Asks dfo-apis for up to MOVE_BATCH of the guest moves recorded for `userId`
 * (`guest_move`), and forgets each one that is done or can never be. Answers
 * how many it asked for and the failures of those that stay recorded. Asking
 * for a finished move again changes nothing in dfo-apis.
 */
export const settlePendingMoves = async (
    db: ServedDb,
    userId: string,
    options: SyncOptions = {},
): Promise<{ asked: number; failures: unknown[] }> => {
    const pending = await db
        .select({ guest: guestMove.guest })
        .from(guestMove)
        .where(eq(guestMove.userId, userId))
        .limit(MOVE_BATCH);
    const ended: string[] = [];
    const failures: unknown[] = [];

    await Promise.all(
        pending.map(async ({ guest }) => {
            try {
                await syncComponentAccount({ kind: 'move-guest', userId, guest }, options);
                ended.push(guest);
            } catch (error) {
                const { status, code } =
                    error instanceof ComponentAccountError
                        ? error
                        : { status: undefined, code: undefined };
                const dropped = code !== undefined && PERMANENT_CODES.has(code);

                console.warn('auth: a guest component move did not finish', {
                    status,
                    code,
                    dropped,
                });

                if (dropped) ended.push(guest);
                else failures.push(error);
            }
        }),
    );

    if (ended.length > 0) {
        await db
            .delete(guestMove)
            .where(and(eq(guestMove.userId, userId), inArray(guestMove.guest, ended)));
    }

    return { asked: pending.length, failures };
};

/**
 * Withdraws every component `userId` owns in dfo-apis, before the account is
 * deleted. Asks whenever the database has been served with component accounts
 * on, whatever V2_COMPONENT_ACCOUNTS_ENABLED says now, since the components
 * outlive the setting. A database never served with it on has no components
 * to delete, and its dfo-apis may lack the route, so nothing is asked.
 * The account's pending guest moves are settled first, because dfo-apis
 * moves nothing to a deleted account and a guest's components would stay
 * public with no owner. The caller fences the account beforehand
 * (`fenceShareTokens`), so no move is recorded after they are read.
 * Throws when a move stays pending, when dfo-apis refuses the deletion, or
 * when the database cannot be read. Once dfo-apis
 * confirms, sets `components_deleted_at`, without which the database refuses
 * to delete the `user` row (the `user_components_deleted` trigger).
 */
export const deleteAccountComponents = async (db: ServedDb, userId: string): Promise<void> => {
    if (!componentAccountsEnabled()) {
        const served = await db.select().from(componentAccountsServed).limit(1);

        if (served.length === 0) return;
    }

    let settled: Awaited<ReturnType<typeof settlePendingMoves>>;

    // Each pass forgets every move it asked for, or throws.
    do {
        settled = await settlePendingMoves(db, userId);

        if (settled.failures.length > 0) throw settled.failures[0];
    } while (settled.asked === MOVE_BATCH);

    await syncComponentAccount({ kind: 'delete-account', userId });
    await db
        .update(user)
        .set({ componentsDeletedAt: sql`now()` })
        .where(eq(user.id, userId));
};
