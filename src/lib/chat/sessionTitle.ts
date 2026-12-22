import { isPrompt, isRefundedPrompt } from '../studio/transcript.ts';

import type { SavedConversation } from './history.ts';

import type { ChatState } from '@/components/organisms/Studio/hooks/useChat';

/**
 * The names a session has: the one the reader `typed`, which it shows, and the
 * last one the harness wrote (`written`), which it shows otherwise. With
 * neither it is unnamed, and shows its first question. `typedAt` is when the
 * reader last typed or cleared a name, in ms since the epoch, so of two tabs'
 * saves the later choice stands (saveConversation).
 */
export type SessionTitle = { typed?: string; written?: string; typedAt?: number };

// The most characters of a title a save keeps.
const SAVED_CHARS = 400;

// `text` cut to what a save keeps. Half an emoji at the end goes too, since
// Postgres refuses a document that holds one.
const cut = (text: string) => text.slice(0, SAVED_CHARS).replace(/[\uD800-\uDBFF]$/, '');

/** The name a session shows, or null while it is unnamed. */
export const nameOf = ({ typed, written }: SessionTitle): string | null => typed ?? written ?? null;

/** What an unnamed session is called while its first turn runs. */
export const PLACEHOLDER_TITLE = 'New session';

/** The title the open session shows. An unnamed one shows a placeholder until
 *  its first turn ends, since the harness writes a title during that turn,
 *  and its first question after. A turn paused on a plan or a question has
 *  not ended, and a refused one never began. */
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

/** The title fields a save of a session holds. An unnamed session is saved
 *  under its first question. */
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

/** The names a save, a share or a fork of one holds. Without `sessionTitle`
 *  the reader typed its title, unless that is the first question. */
export const titleOfSave = ({
    title,
    sessionTitle,
    messages,
}: Pick<SavedConversation, 'title' | 'sessionTitle' | 'messages'>): SessionTitle => {
    if (sessionTitle) return sessionTitle;

    const first = messages.find((message) => message.role === 'user')?.text;

    return first !== undefined && cut(first) === title ? {} : { typed: title };
};

/** What a share tells of a session's names: the one it shows. */
export const sharedTitle = ({ typed, written }: SessionTitle): SessionTitle => ({
    ...(typed !== undefined ? { typed } : written !== undefined && { written }),
});
