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

export const conversationOwners = (agentSessionId: string): Promise<(string | null)[]> =>
    sessionOwners(db, agentSessionId);

export const claimConversationOwner = (
    agentSessionId: string,
    userId: string,
): Promise<(string | null)[]> => claimSessionOwner(db, agentSessionId, userId);

export const upsertConversation = (userId: string, saved: ConversationSave): Promise<Stored> =>
    saveConversation(db, userId, saved);

export const deleteConversation = (userId: string, id: string): Promise<void> =>
    deleteSavedConversation(db, userId, id);
