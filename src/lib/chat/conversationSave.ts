import { and, asc, eq, isNotNull, sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';

import { forkOf } from './fork.ts';
import type { SavedConversation } from './history.ts';
import { type ConversationSave, hasChanges, sessionSaveOf, withChanges } from './saveChanges.ts';

import { isConversationId } from '../studio/studioAccess.ts';

import { conversation, deletedConversation, studioSessionOwner, user } from '../../../db/schema.ts';

export type SaveDb<TSchema extends Record<string, unknown> = Record<string, never>> = Pick<
    NodePgDatabase<TSchema>,
    'select' | 'insert' | 'update' | 'transaction'
>;

type OwnerDb = Pick<NodePgDatabase, 'select' | 'insert' | 'update'>;

export const MAX_SAVE_WRITER_CHARS = 64;

/**
 * The page mints `saveWriter` once per load and raises `saveSeq` for each snapshot, so its newest
 * save wins in whatever order they arrive.
 */
type SaveOrder = { saveWriter?: unknown; saveSeq?: unknown };

const hasSaveOrder = ({ saveWriter, saveSeq }: SavedConversation & SaveOrder): boolean =>
    saveWriter === undefined && saveSeq === undefined
        ? true
        : typeof saveWriter === 'string' &&
          saveWriter.length <= MAX_SAVE_WRITER_CHARS &&
          isConversationId(saveWriter) &&
          typeof saveSeq === 'number' &&
          Number.isSafeInteger(saveSeq) &&
          saveSeq >= 0;

const hasSessionTitle = ({ sessionTitle: title }: SavedConversation): boolean =>
    title === undefined ||
    (typeof title === 'object' &&
        title !== null &&
        !Array.isArray(title) &&
        [title.typed, title.written].every(
            (name) => name === undefined || typeof name === 'string',
        ) &&
        (title.typedAt === undefined || typeof title.typedAt === 'number'));

export const isSaveableConversation = (
    id: string,
    body: ConversationSave | null,
): body is ConversationSave =>
    !!body &&
    body.id === id &&
    isConversationId(id) &&
    typeof body.title === 'string' &&
    Array.isArray(body.messages) &&
    hasSaveOrder(body) &&
    hasSessionTitle(body) &&
    hasChanges(body) &&
    (body.sessionId == null ||
        (typeof body.sessionId === 'string' && isConversationId(body.sessionId)));

/**
 * Older saves stored any `sessionId`, including `''`, which the save and the Studio proxy would
 * refuse.
 */
export const readSavedConversation = (data: SavedConversation): SavedConversation =>
    data.sessionId == null ||
    (typeof data.sessionId === 'string' && isConversationId(data.sessionId))
        ? data
        : { ...data, sessionId: null };

/**
 * Older shares stored the owner's harness id, and a copy of a share is always newer than the
 * conversation it came from. So the oldest save naming a harness conversation is its owner's.
 */
const claimFromSaves = async (db: OwnerDb, agentSessionId: string) => {
    await db
        .insert(studioSessionOwner)
        .select(
            db
                .select({
                    agentSessionId: sql<string>`${conversation.agentSessionId}`.as(
                        'agent_session_id',
                    ),
                    userId: conversation.userId,
                    createdAt: sql<Date>`now()`.as('created_at'),
                    unsavedAt: sql<null>`null::timestamptz`.as('unsaved_at'),
                    queuedAt: sql<null>`null::timestamptz`.as('queued_at'),
                    erasedAt: sql<null>`null::timestamptz`.as('erased_at'),
                })
                .from(conversation)
                .where(eq(conversation.agentSessionId, agentSessionId))
                .orderBy(asc(conversation.createdAt), asc(conversation.id))
                .limit(1),
        )
        .onConflictDoNothing({ target: studioSessionOwner.agentSessionId });
};

/**
 * The oldest saver owns the harness conversation, whoever `userId` is, and `userId` when no save
 * names it. Clearing `unsaved_at` keeps the daily erasure (db/conversation-erase.ts) off a
 * conversation in use. Throws when `userId` has no user row, so the Studio proxy forwards nothing
 * unowned.
 */
const bindSessionOwner = async (db: OwnerDb, agentSessionId: string, userId: string) => {
    const [caller] = await db
        .select({ id: user.id })
        .from(user)
        .where(eq(user.id, userId))
        .limit(1);

    if (!caller) {
        throw new Error('The account claiming a harness conversation has no user row.');
    }

    await claimFromSaves(db, agentSessionId);
    await db
        .insert(studioSessionOwner)
        .values({ agentSessionId, userId })
        .onConflictDoNothing({ target: studioSessionOwner.agentSessionId });
    // Writing the row makes an erasure that is taking the owner off at this moment check it again.
    await db
        .update(studioSessionOwner)
        .set({ unsavedAt: null })
        .where(
            and(
                eq(studioSessionOwner.agentSessionId, agentSessionId),
                eq(studioSessionOwner.userId, userId),
                isNotNull(studioSessionOwner.unsavedAt),
            ),
        );
};

const readOwners = async (db: OwnerDb, agentSessionId: string) => {
    const rows = await db
        .select({ userId: studioSessionOwner.userId })
        .from(studioSessionOwner)
        .where(eq(studioSessionOwner.agentSessionId, agentSessionId));

    return rows.map((row) => row.userId);
};

const kept = sql`(${conversation.data} -> 'sessionTitle')`;
const sent = sql`coalesce(excluded.data -> 'sessionTitle', '{}')`;
// True when the reader typed or cleared a name later than any the sent save knows of, or the sent
// save comes from a page that knows none.
const keepsName = sql`coalesce(
    ${kept} is not null and excluded.data -> 'sessionTitle' is null
        or (${kept} -> 'typedAt') > coalesce(${sent} -> 'typedAt', '0'),
    false
)`;
const keptName = sql`coalesce(${kept} ->> 'typed', ${sent} ->> 'written', ${conversation.title})`;

/** `behind` when it left the session part, which another page wrote since. */
export type Stored = 'saved' | 'behind' | 'deleted';

/**
 * Writes only the parts the save says its page `changed`, so a tab left open leaves what another
 * tab saved. A document with no `changed` replaces the stored one. One page's older snapshot that
 * arrives last changes nothing and still succeeds.
 * A save that writes the row gives the harness conversation it names an owner, if it has none, in
 * the same transaction, and a refused one claims nothing. A save naming a harness conversation
 * nobody owns is stored as a fork. A conversation its owner deleted is not stored again.
 */
export const saveConversation = async <TSchema extends Record<string, unknown>>(
    db: SaveDb<TSchema>,
    userId: string,
    { changed, ...document }: ConversationSave,
): Promise<Stored> =>
    db.transaction(async (tx) => {
        // The lock makes another save of the row wait until this one is written.
        const [stored] = changed
            ? await tx
                  .select({ data: conversation.data })
                  .from(conversation)
                  .where(and(eq(conversation.id, document.id), eq(conversation.userId, userId)))
                  .for('update')
            : [];
        const { saved, behind } =
            changed && stored
                ? withChanges(stored.data as SavedConversation, document, changed)
                : {
                      saved: { ...document, sessionSave: sessionSaveOf(document) },
                      behind: false,
                  };
        const answer = behind ? 'behind' : 'saved';
        const values = {
            id: saved.id,
            userId,
            title: saved.title,
            agentSessionId: saved.sessionId,
            turnCount: saved.turnCount,
            data: saved,
            updatedAt: new Date(saved.updatedAt),
        };
        const written = await tx
            .insert(conversation)
            .values(values)
            .onConflictDoUpdate({
                target: conversation.id,
                set: {
                    title: sql`case when ${keepsName} then ${keptName} else excluded.title end`,
                    agentSessionId: values.agentSessionId,
                    turnCount: values.turnCount,
                    data: sql`case when ${keepsName}
                        then excluded.data || jsonb_build_object(
                            'title', ${keptName},
                            'sessionTitle', ${kept} || (${sent} - 'typed' - 'typedAt')
                        )
                        else excluded.data end`,
                    updatedAt: values.updatedAt,
                },
                // A missing order field makes the comparison null, which coalesce turns into a
                // write.
                setWhere: and(
                    eq(conversation.userId, userId),
                    sql`not coalesce(
                        (${conversation.data} -> 'saveWriter') = (excluded.data -> 'saveWriter')
                            and (${conversation.data} -> 'saveSeq') > (excluded.data -> 'saveSeq'),
                        false
                    )`,
                ),
            })
            .returning({ id: conversation.id });

        if (written.length === 0) return answer;

        // Read after the insert, which waits for a deletion under way, so the record of that deletion
        // is seen.
        const deleted = await tx
            .select({ id: deletedConversation.id })
            .from(deletedConversation)
            .where(eq(deletedConversation.id, saved.id));

        if (deleted.length > 0) {
            await tx.delete(conversation).where(eq(conversation.id, saved.id));

            return 'deleted';
        }

        if (saved.sessionId) {
            await bindSessionOwner(tx, saved.sessionId, userId);

            if ((await readOwners(tx, saved.sessionId)).includes(null)) {
                await tx
                    .update(conversation)
                    .set({
                        agentSessionId: null,
                        data: sql`${conversation.data} || ${JSON.stringify({
                            ...forkOf(saved),
                            sessionId: null,
                        })}::jsonb`,
                    })
                    .where(eq(conversation.id, saved.id));
            }
        }

        return answer;
    });

/**
 * The harness conversation keeps its owner row, which is how the daily erasure
 * (db/conversation-erase.ts) finds it.
 */
export const deleteSavedConversation = async <TSchema extends Record<string, unknown>>(
    db: SaveDb<TSchema>,
    userId: string,
    id: string,
): Promise<void> => {
    await db.transaction(async (tx) => {
        // The record's foreign key locks the account, so it is locked first, in the order an
        // account deletion takes the locks.
        await tx.select({ id: user.id }).from(user).where(eq(user.id, userId)).for('key share');

        const deleted = await tx
            .delete(conversation)
            .where(and(eq(conversation.userId, userId), eq(conversation.id, id)))
            .returning({ id: conversation.id, userId: conversation.userId });

        if (deleted.length > 0) {
            await tx.insert(deletedConversation).values(deleted).onConflictDoNothing();
        }
    });
};

/** A list of none or one. A null owner is an account since deleted, and the conversation belongs
 *  to nobody. */
export const sessionOwners = async (
    db: OwnerDb,
    agentSessionId: string,
): Promise<(string | null)[]> => {
    const owners = await readOwners(db, agentSessionId);

    if (owners.length > 0) {
        return owners;
    }

    await claimFromSaves(db, agentSessionId);

    return readOwners(db, agentSessionId);
};

/**
 * Every signed-in turn calls this, which keeps the erasure off its conversation. Every concurrent
 * claim answers the same owner.
 */
export const claimSessionOwner = async (
    db: OwnerDb,
    agentSessionId: string,
    userId: string,
): Promise<(string | null)[]> => {
    await bindSessionOwner(db, agentSessionId, userId);

    return readOwners(db, agentSessionId);
};
