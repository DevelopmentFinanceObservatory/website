import type { SavedConversation } from './history';
import type { ConversationSave } from './saveChanges';

import type { ConversationMeta } from '@/lib/chat/conversationSearch';

/**
 * Browser side of the account history: the /api/conversations calls the
 * Studio makes. All best-effort — a failed save is logged, never surfaced as
 * a blocking error (the canvas keeps working; the next change retries).
 */

export type { ConversationMeta };

export const fetchHistory = async (q?: string): Promise<ConversationMeta[]> => {
    const url = q ? `/api/conversations?q=${encodeURIComponent(q)}` : '/api/conversations';
    const res = await fetch(url, { cache: 'no-store' });

    if (!res.ok) {
        return [];
    }

    const body = (await res.json()) as { conversations?: ConversationMeta[] };

    return body.conversations ?? [];
};

export const fetchConversation = async (id: string): Promise<SavedConversation | null> => {
    const res = await fetch(`/api/conversations/${encodeURIComponent(id)}`, {
        cache: 'no-store',
    });

    if (!res.ok) {
        return null;
    }

    const body = (await res.json()) as { conversation?: SavedConversation };

    return body.conversation ?? null;
};

/** What came of a save: `deleted` when the conversation was deleted, in
 *  another tab or on another device, so the site stores it no more. */
export type SaveOutcome = 'saved' | 'failed' | 'deleted';

// Later saves wait for this one, so one that never answers is given up.
const SAVE_TIMEOUT_MS = 30_000;

export const pushConversation = async (saved: ConversationSave): Promise<SaveOutcome> => {
    try {
        const res = await fetch(`/api/conversations/${encodeURIComponent(saved.id)}`, {
            method: 'PUT',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(saved),
            signal: AbortSignal.timeout(SAVE_TIMEOUT_MS),
        });

        if (res.ok) {
            return 'saved';
        }

        console.warn('History save failed', res.status);

        return res.status === 410 ? 'deleted' : 'failed';
    } catch (error) {
        console.warn('History save failed', error);

        return 'failed';
    }
};

export const removeConversation = async (id: string): Promise<boolean> => {
    const res = await fetch(`/api/conversations/${encodeURIComponent(id)}`, {
        method: 'DELETE',
    });

    return res.ok;
};
