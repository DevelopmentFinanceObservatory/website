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

/** The account's saved conversation `id`, null when it has none. Throws when the answer does not say. */
export const fetchConversation = async (
    id: string,
    signal?: AbortSignal,
): Promise<SavedConversation | null> => {
    const res = await fetch(`/api/conversations/${encodeURIComponent(id)}`, {
        cache: 'no-store',
        signal,
    });

    if (res.status === 404 || res.status === 410) {
        return null;
    }

    if (!res.ok) {
        throw new Error(`The conversation was answered ${res.status}.`);
    }

    return ((await res.json()) as { conversation: SavedConversation }).conversation;
};

/** What came of a save: `deleted` when the conversation was deleted, in
 *  another tab or on another device, so the site stores it no more, and
 *  `behind` when all of it was saved but the session part, since another page
 *  wrote a newer one (withChanges). */
export type SaveOutcome = 'saved' | 'behind' | 'failed' | 'deleted';

// Later saves wait for this one, so one that never answers is given up. A large one gets the time a
// slow uplink (16 characters a millisecond, about 128 kbit/s) needs to send it.
const saveTimeout = (body: string) => 30_000 + Math.ceil(body.length / 16);

export const pushConversation = async (saved: ConversationSave): Promise<SaveOutcome> => {
    try {
        const body = JSON.stringify(saved);
        const res = await fetch(`/api/conversations/${encodeURIComponent(saved.id)}`, {
            method: 'PUT',
            headers: { 'content-type': 'application/json' },
            body,
            signal: AbortSignal.timeout(saveTimeout(body)),
        });

        if (res.ok) {
            return ((await res.json()) as { behind?: boolean }).behind ? 'behind' : 'saved';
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
