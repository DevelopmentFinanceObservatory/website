import { isPrompt, isRefundedPrompt } from '../studio/transcript.ts';

import type { SavedConversation } from './history.ts';

import type { ChatState } from '@/components/organisms/Studio/hooks/useChat';

/**
 * `typed` by the reader wins over `written` by the harness. `typedAt` lets the later of two tabs'
 * choices stand.
 */
export type SessionTitle = { typed?: string; written?: string; typedAt?: number };

const SAVED_CHARS = 400;

// Half an emoji at the end goes too, since Postgres refuses a document that has one.
const cut = (text: string) => text.slice(0, SAVED_CHARS).replace(/[\uD800-\uDBFF]$/, '');

export const nameOf = ({ typed, written }: SessionTitle): string | null => typed ?? written ?? null;

export const PLACEHOLDER_TITLE = 'New session';

/** Placeholder until the first turn ends, since the harness writes a title during it. A turn
 *  paused on a plan or a question has not ended, and a refused one never began. */
export const liveTitle = (
    title: SessionTitle,
    firstQuestion: string,
    chat: Pick<ChatState, 'messages' | 'thinking' | 'clarify' | 'plan'>,
): string => {
    const name = nameOf(title);

    if (name !== null) return name;

    const open = chat.thinking || chat.clarify !== null || !!chat.plan?.live;

    const asked = chat.messages.filter(
        (message) => isPrompt(message) && !isRefundedPrompt(message),
    );

    return open && asked.length === 1 ? PLACEHOLDER_TITLE : firstQuestion;
};

export const savedTitle = (
    title: SessionTitle,
    firstQuestion: string,
): Pick<SavedConversation, 'title' | 'sessionTitle'> => ({
    title: cut(nameOf(title) ?? firstQuestion),
    sessionTitle: {
        ...title,
        ...(title.typed !== undefined && { typed: cut(title.typed) }),
    },
});

/** Without `sessionTitle`, the title counts as typed by the reader unless it is the first
 *  question. */
export const titleOfSave = ({
    title,
    sessionTitle,
    messages,
}: Pick<SavedConversation, 'title' | 'sessionTitle' | 'messages'>): SessionTitle => {
    if (sessionTitle) return sessionTitle;

    const first = messages.find((message) => message.role === 'user')?.text;

    return first !== undefined && cut(first) === title ? {} : { typed: title };
};

export const sharedTitle = ({ typed, written }: SessionTitle): SessionTitle => ({
    ...(typed !== undefined ? { typed } : written !== undefined && { written }),
});
