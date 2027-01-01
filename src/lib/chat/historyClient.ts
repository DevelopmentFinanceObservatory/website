import type { SavedConversation } from './history';
import type { ConversationSave } from './saveChanges';

import type { ConversationMeta } from '@/lib/chat/conversationSearch';

/**
 * Best-effort: a failed save is logged and never blocks the Studio, and the next change retries.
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

/** Null when the account has no such conversation, and throws when the answer does not say. */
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

/** `behind` is a save stored without its session part, since another page wrote a newer one. */
export type SaveOutcome = 'saved' | 'behind' | 'failed' | 'deleted';

// Later saves wait for this one. A large one gets the time a slow uplink (about 128 kbit/s) needs.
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
