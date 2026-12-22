import { isPrompt } from '../studio/transcript.ts';

import type { SavedConversation } from './history.ts';

import type { ChatState } from '@/components/organisms/Studio/hooks/useChat';

/**
 * A session's title and who gave it: the reader, whose title nothing
 * replaces, or the harness, whose next one replaces it. A session with
 * neither is null, and shows its first question.
 */
export type SessionTitle = { text: string; by: 'reader' | 'harness' };

// The most characters of a title a save keeps.
const SAVED_CHARS = 400;

/** What an unnamed session is called while its first turn runs. */
export const PLACEHOLDER_TITLE = 'New session';

/** The title the open session shows. An unnamed one shows a placeholder until
 *  its first turn ends, since the harness writes a title during that turn,
 *  and its first question after. A turn paused on a plan or a question has
 *  not ended. */
export const liveTitle = (
    title: SessionTitle | null,
    firstQuestion: string,
    chat: Pick<ChatState, 'messages' | 'thinking' | 'clarify' | 'plan'>,
): string => {
    if (title) return title.text;

    const open = chat.thinking || chat.clarify !== null || !!chat.plan?.live;

    return open && chat.messages.filter(isPrompt).length === 1 ? PLACEHOLDER_TITLE : firstQuestion;
};

/** The title fields a save of a session holds. An unnamed session is saved
 *  under its first question. */
export const savedTitle = (
    title: SessionTitle | null,
    firstQuestion: string,
): Pick<SavedConversation, 'title' | 'titleWritten'> => ({
    title: (title?.text ?? firstQuestion).slice(0, SAVED_CHARS),
    ...(title && { titleWritten: title.by === 'harness' }),
});

/** The title a save, a share or a fork of one holds. Without `titleWritten`
 *  it is the reader's, unless it is the first question. */
export const titleOfSave = ({
    title,
    titleWritten,
    messages,
}: Pick<SavedConversation, 'title' | 'titleWritten' | 'messages'>): SessionTitle | null => {
    if (typeof titleWritten === 'boolean') {
        return { text: title, by: titleWritten ? 'harness' : 'reader' };
    }

    const first = messages.find((message) => message.role === 'user')?.text;

    return first?.slice(0, SAVED_CHARS) === title ? null : { text: title, by: 'reader' };
};

/** The title once the harness has written `text`. */
export const withWrittenTitle = (title: SessionTitle | null, text: string): SessionTitle =>
    title && (title.by === 'reader' || title.text === text) ? title : { text, by: 'harness' };
