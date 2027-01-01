import { and, eq, inArray, isNull, lt, or, sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';

import { shareCleanup, shareToken, user } from '../../../db/schema.ts';

/**
 * With no path-alias dependency, these run under `node --test` against a migrated test database.
 */

export type ShareTokenDb = Pick<NodePgDatabase, 'select' | 'insert' | 'update' | 'delete'>;

// An attempt renews its fence before each take-down, which takes at most 35 seconds. The window
// ends a fence left behind by a failed delete, for which Better Auth has no hook, or by a request
// that died, which would otherwise stop the account sharing for good.
const FENCE_HOLDS = sql.raw(`interval '15 minutes'`);

export const unfenced = (userId: string) =>
    and(
        eq(user.id, userId),
        or(isNull(user.deletingAt), lt(user.deletingAt, sql`now() - ${FENCE_HOLDS}`)),
    );

/** The `deleting_at` the attempt set, as Postgres prints it, so it compares equal to the stored
 *  value to the microsecond. */
export type Fence = string | null;

/**
 * False when the share's token belongs to another user, and when `userId`'s account is being
 * deleted or is gone. The insert reads the user row `FOR SHARE`, so a token either commits before
 * the fence, and the deletion's list of tokens finds it, or is refused.
 */
export const putShareToken = async (
    db: ShareTokenDb,
    { shareId, userId, writeToken }: { shareId: string; userId: string; writeToken: string },
): Promise<boolean> => {
    const written = await db
        .insert(shareToken)
        .select((qb) =>
            qb
                .select({
                    shareId: sql<string>`${shareId}`.as('share_id'),
                    userId: user.id,
                    writeToken: sql<string>`${writeToken}`.as('write_token'),
                    createdAt: sql<Date>`now()`.as('created_at'),
                })
                .from(user)
                .where(unfenced(userId))
                .for('share'),
        )
        .onConflictDoUpdate({
            target: shareToken.shareId,
            set: {
                writeToken,
                createdAt: sql`case when ${shareToken.writeToken} = ${writeToken} then ${shareToken.createdAt} else now() end`,
            },
            setWhere: eq(shareToken.userId, userId),
        })
        .returning({ shareId: shareToken.shareId });

    return written.length > 0;
};

export const readShareToken = async (
    db: ShareTokenDb,
    { shareId, userId }: { shareId: string; userId: string },
): Promise<string | null> => {
    const [row] = await db
        .select({ writeToken: shareToken.writeToken })
        .from(shareToken)
        .where(and(eq(shareToken.shareId, shareId), eq(shareToken.userId, userId)))
        .limit(1);

    return row?.writeToken ?? null;
};

export const ownsShare = async (
    db: ShareTokenDb,
    { shareId, userId }: { shareId: string; userId: string | null | undefined },
): Promise<boolean> => (userId ? (await readShareToken(db, { shareId, userId })) !== null : false);

/**
 * Reads the user row `FOR SHARE`, so a fence being set waits for the surrounding transaction to
 * end.
 */
export const holdShareToken = async (
    db: ShareTokenDb,
    { shareId, userId }: { shareId: string; userId: string },
): Promise<string | null> => {
    const [row] = await db
        .select({ writeToken: shareToken.writeToken })
        .from(shareToken)
        .innerJoin(user, eq(user.id, shareToken.userId))
        .where(and(eq(shareToken.shareId, shareId), unfenced(userId)))
        .for('share', { of: user });

    return row?.writeToken ?? null;
};

export const heldShares = async (
    db: ShareTokenDb,
    { shareIds, userId }: { shareIds: string[]; userId: string },
): Promise<string[]> =>
    (
        await db
            .select({ shareId: shareToken.shareId })
            .from(shareToken)
            .where(and(eq(shareToken.userId, userId), inArray(shareToken.shareId, shareIds)))
    ).map(({ shareId }) => shareId);

export const listShareTokens = (
    db: ShareTokenDb,
    userId: string,
): Promise<{ shareId: string; writeToken: string }[]> =>
    db
        .select({ shareId: shareToken.shareId, writeToken: shareToken.writeToken })
        .from(shareToken)
        .where(eq(shareToken.userId, userId))
        .orderBy(shareToken.shareId);

export const deleteShareToken = async (
    db: ShareTokenDb,
    { shareId, userId }: { shareId: string; userId: string },
): Promise<void> => {
    await db
        .delete(shareToken)
        .where(and(eq(shareToken.shareId, shareId), eq(shareToken.userId, userId)));
};

export const shareTokensFenced = async (db: ShareTokenDb, userId: string): Promise<boolean> => {
    const [row] = await db.select({ id: user.id }).from(user).where(unfenced(userId)).limit(1);

    return row === undefined;
};

/** Must commit before the list of tokens to take down is read. */
export const fenceShareTokens = async (db: ShareTokenDb, userId: string): Promise<Fence> => {
    const [row] = await db
        .update(user)
        .set({ deletingAt: sql`now()` })
        .where(eq(user.id, userId))
        .returning({ fence: sql<string>`${user.deletingAt}::text` });

    return row?.fence ?? null;
};

/** Null when the account no longer has `fence`, because another attempt replaced it or lifted
 *  its own. */
export const refreshFence = async (
    db: ShareTokenDb,
    { userId, fence }: { userId: string; fence: Fence },
): Promise<Fence> => {
    if (fence === null) {
        return null;
    }

    const [row] = await db
        .update(user)
        .set({ deletingAt: sql`now()` })
        .where(and(eq(user.id, userId), eq(user.deletingAt, sql`${fence}::timestamptz`)))
        .returning({ fence: sql<string>`${user.deletingAt}::text` });

    return row?.fence ?? null;
};

/** A fence another attempt has set since stays. */
export const unfenceShareTokens = async (
    db: ShareTokenDb,
    { userId, fence }: { userId: string; fence: Fence },
): Promise<void> => {
    if (fence === null) {
        return;
    }

    await db
        .update(user)
        .set({ deletingAt: null })
        .where(and(eq(user.id, userId), eq(user.deletingAt, sql`${fence}::timestamptz`)));
};

export const recordShareCleanup = async (
    db: ShareTokenDb,
    row: { shareId: string; userId: string; writeToken: string; reason: string },
): Promise<void> => {
    await db.insert(shareCleanup).values(row).onConflictDoNothing();
};
