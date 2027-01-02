import { and, desc, eq } from 'drizzle-orm';

import {
    LIST_LIMIT,
    searchConversations as searchIn,
    type ConversationMeta,
} from './conversationSearch';
import {
    claimSessionOwner,
    deleteSavedConversation,
    readSavedConversation,
    saveConversation,
    type Stored,
    sessionOwners,
} from './conversationSave';
import type { SavedConversation } from './history';
import type { ConversationSave } from './saveChanges';

import { db } from '@/lib/db';
import { conversation } from '../../../db/schema';

/**
 * Server-side conversation history (Postgres). One row per conversation:
 * the list columns (title, updated, turns, agent session) plus the whole
 * SavedConversation document as JSON — exactly what the Studio needs to
 * reopen a canvas as it was left. Every query is scoped to the owner.
 */

export const listConversations = async (userId: string): Promise<ConversationMeta[]> => {
    const rows = await db
        .select({
            id: conversation.id,
            title: conversation.title,
            updatedAt: conversation.updatedAt,
            turnCount: conversation.turnCount,
        })
        .from(conversation)
        .where(eq(conversation.userId, userId))
        .orderBy(desc(conversation.updatedAt))
        .limit(LIST_LIMIT);

    return rows.map((row) => ({ ...row, updatedAt: row.updatedAt.getTime() }));
};

/** Title + transcript search (see conversationSearch.ts), newest first. */
export const searchConversations = (userId: string, q: string): Promise<ConversationMeta[]> =>
    searchIn(db, userId, q);

export const getConversation = async (
    userId: string,
    id: string,
): Promise<SavedConversation | null> => {
    const [row] = await db
        .select({ data: conversation.data })
        .from(conversation)
        .where(and(eq(conversation.userId, userId), eq(conversation.id, id)))
        .limit(1);

    return row ? readSavedConversation(row.data as SavedConversation) : null;
};

/** The account the harness conversation `agentSessionId` belongs to, as a
 *  list of none or one, null for a deleted account
 *  (src/lib/studio/studioAccess). A conversation with no owner row goes to
 *  the account behind the oldest save naming it (sessionOwners). */
export const conversationOwners = (agentSessionId: string): Promise<(string | null)[]> =>
    sessionOwners(db, agentSessionId);

/** Give a harness conversation no account owns to its oldest saver, or to
 *  `userId` when no save names it, and answer its owner (claimSessionOwner). */
export const claimConversationOwner = (
    agentSessionId: string,
    userId: string,
): Promise<(string | null)[]> => claimSessionOwner(db, agentSessionId, userId);

/** Insert, or write what the page changed; see saveConversation for that and who a harness conversation
 *  belongs to. */
export const upsertConversation = (userId: string, saved: ConversationSave): Promise<Stored> =>
    saveConversation(db, userId, saved);

export const deleteConversation = (userId: string, id: string): Promise<void> =>
    deleteSavedConversation(db, userId, id);
