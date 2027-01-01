/**
 * The questions of a Studio transcript. A prompt (a user message that opens a turn) starts a
 * question, and an answer to a paused turn belongs to the question it answers. The reply is the
 * text of the last bot message before the next prompt.
 */
import { messageTurns } from './activityView.ts';
import { plainTextFromNote } from './note.ts';
import { isPrompt } from './transcript.ts';

import type { ChatMessage } from '@/components/organisms/Studio/hooks/useChat';
import type { ActivityEntry } from '@/lib/studio/activity';
import type { ApprovedPlan } from '@/lib/studio/plan';
import type { ApplyChoiceSuggestion } from '@/lib/studio/wire';

type UserMessage = Extract<ChatMessage, { role: 'user' }>;

export type CardEdit = NonNullable<UserMessage['edit']>;

export type Question = {
    turn: number;
    text: string;
    about: string | null;
    /** Set on a card change, which asks nothing new of the conversation. */
    edit: CardEdit | null;
    refused: boolean;
    reply: string;
    plan: ApprovedPlan | null;
    followups: string[];
    chips: ApplyChoiceSuggestion[];
};

export const promptsOf = (
    messages: readonly ChatMessage[],
    activity: readonly ActivityEntry[],
): Question[] => {
    const turns = messageTurns(messages, activity);
    const questions: Question[] = [];
    let open: Question | null = null;

    messages.forEach((message, at) => {
        if (message.role === 'user') {
            if (!isPrompt(message)) return;

            open = {
                turn: turns[at] ?? 0,
                text: message.text,
                about: message.card?.title ?? null,
                edit: message.edit ?? null,
                refused: !!message.refunded,
                reply: '',
                plan: null,
                followups: [],
                chips: [],
            };
            questions.push(open);

            return;
        }

        if (!open) return;

        open.reply = message.text;
        open.followups = message.followups ?? [];
        open.chips = message.chips ?? [];

        if (message.plan) open.plan = message.plan;
    });

    return questions;
};

export const questionsOf = (
    messages: readonly ChatMessage[],
    activity: readonly ActivityEntry[],
): Question[] => promptsOf(messages, activity).filter((question) => !question.edit);

export const anchorsOf = (messages: readonly ChatMessage[]): Record<number, string> => {
    const anchors: Record<number, string> = {};

    for (const message of messages) {
        if (message.role === 'user' && message.turn !== undefined && message.cardId) {
            anchors[message.turn] = message.cardId;
        }
    }

    return anchors;
};

/** The newest prompt's turn while the chat is thinking, else null. A card change redraws one card
 *  and answers no question, so it gives null. A queued question starts as the turn before it ends,
 *  so the turn changes with no null between them. */
export const answeringTurn = (
    messages: readonly ChatMessage[],
    thinking: boolean,
): number | null => {
    const asked = messages.findLast(isPrompt);

    return thinking && asked?.role === 'user' && !asked.edit ? (asked.turn ?? null) : null;
};

export const firstSentence = (text: string): string => {
    const line =
        plainTextFromNote(text.trim())
            .split('\n')
            .find((candidate) => candidate.trim()) ?? '';
    const plain = line
        .trim()
        .replace(/^(#{1,6}\s+|[-*+]\s+|\d+[.)]\s+|>\s*)/, '')
        .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
        .replace(/\*\*|`/g, '')
        .replace(/(^|\W)[_*]([^_*]+)[_*](?=\W|$)/g, '$1$2')
        .trim();
    const end = plain.search(/[.!?](\s|$)/);

    return end === -1 ? plain : plain.slice(0, end + 1);
};

export type ReplyPart = { text: string; strong: boolean };

const PREVIEW_CAP = 320;

// Stands for `**` while emphasis is dropped, so a bold span's stars are not read as emphasis.
const BOLD = '\u0000';

const STRUCTURED_LINE = /^\s*([-*+]\s|\d+[.)]\s|\||```|~~~)/;

/**
 * The opening of a reply as prose. The first list item, table row or code fence ends it, else a
 * word boundary near PREVIEW_CAP. `more` is true when the reply goes on past it.
 */
export const replyPreview = (text: string): { parts: ReplyPart[]; more: boolean } => {
    const lines = plainTextFromNote(text.trim()).split('\n');
    const stop = lines.findIndex((line) => STRUCTURED_LINE.test(line));
    const prose = (stop === -1 ? lines : lines.slice(0, stop))
        .map((line) => line.trim().replace(/^(#{1,6}\s+|>\s*)/, ''))
        .join(' ')
        .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
        .replace(/`/g, '')
        .replaceAll('**', BOLD)
        .replace(/(^|\W)[_*]([^_*]+)[_*](?=\W|$)/g, '$1$2')
        .replace(/\s+/g, ' ')
        .trim();
    const cut = prose.length > PREVIEW_CAP;
    const space = prose.lastIndexOf(' ', PREVIEW_CAP);
    const kept = cut ? prose.slice(0, space > 0 ? space : PREVIEW_CAP).trimEnd() : prose;
    const parts = kept
        .split(BOLD)
        .map((run, at) => ({ text: run, strong: at % 2 === 1 }))
        .filter((part) => part.text);

    return { parts, more: cut || stop !== -1 };
};
