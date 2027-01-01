import type { ChatMessage } from '@/components/organisms/Studio/hooks/useChat';
import type { ShareMark } from '@/lib/chat/history';

import { editOfMark, type ChangeEdit } from './cardChange.ts';
import type { CardChangeMark } from './wire.ts';

/**
 * An answer to a paused turn continues that turn, so it neither numbers turns nor counts as a
 * prompt.
 */
export const isPrompt = (message: ChatMessage): boolean =>
    message.role === 'user' && !message.answer;

/** The site's prompt meter gave the prompt back, so it does not count against a guest's limit. */
export const isRefundedPrompt = (message: ChatMessage): boolean =>
    message.role === 'user' && !!message.refunded;

/** The refused turn is the latest, since a new turn waits until the one in flight ends. */
export const withRefundedPrompt = (messages: ChatMessage[]): ChatMessage[] => {
    const index = messages.findLastIndex(isPrompt);
    const prompt = messages[index];

    if (prompt?.role !== 'user' || prompt.refunded) {
        return messages;
    }

    return messages.map((message, at) => (at === index ? { ...prompt, refunded: true } : message));
};

// Opened a turn of this conversation's harness session: an inherited prompt is of the conversation
// a fork copied.
const isOwnPrompt = (message: ChatMessage): message is Extract<ChatMessage, { role: 'user' }> =>
    message.role === 'user' &&
    isPrompt(message) &&
    !message.refunded &&
    !message.inherited &&
    !message.unkeyed;

/**
 * The harness turn each of the conversation's prompts opened, keyed by the prompt's position in
 * `messages`. Only a prompt the harness confirmed (`harnessTurn`) has one: a prompt saved before
 * its turn arrived has none until a read confirms it (`withReadPrompts`).
 */
export const promptTurns = (messages: readonly ChatMessage[]): Map<number, number> => {
    const turns = new Map<number, number>();

    for (const [at, message] of messages.entries()) {
        if (isOwnPrompt(message) && message.harnessTurn !== undefined) {
            turns.set(at, message.harnessTurn);
        }
    }

    return turns;
};

export const heldTurns = (messages: readonly ChatMessage[]): number =>
    Math.max(0, ...promptTurns(messages).values());

/**
 * The `since` to read the harness's state with: 0 for a transcript whose prompts are keyed against
 * every turn, else the turn before the lowest one the transcript lacks, so a turn another tab ran
 * comes back, else the turn before the latest, in case that one closed after the page left with its
 * reply still empty.
 */
export const readSince = (messages: readonly ChatMessage[]): number => {
    if (isUnkeyedSave(messages)) return 0;

    const held = new Set(promptTurns(messages).values());
    const latest = heldTurns(messages);
    let lacking = 1;

    while (held.has(lacking)) {
        lacking += 1;
    }

    return Math.max(0, Math.min(lacking, latest) - 1);
};

/** As a fork inherits the transcript, so none of its prompts keys a turn of the fork's session. */
export const withInherited = (messages: ChatMessage[]): ChatMessage[] =>
    messages.every((message) => message.inherited)
        ? messages
        : messages.map((message) => ({ ...message, inherited: true }));

/**
 * The transcript once its harness session is gone. Every message is marked `inherited`, since a new
 * session numbers its turns from 1 again, maybe under the same id. `turn` is the page turn of a
 * prompt the new session has just admitted, which keeps that prompt and what follows it.
 */
export const withSessionLeft = (messages: ChatMessage[], turn?: number): ChatMessage[] => {
    const until =
        turn === undefined
            ? messages.length
            : messages.findLastIndex(
                  (message) => message.role === 'user' && !message.answer && message.turn === turn,
              );

    if (until < 0) {
        return messages;
    }

    const left = withInherited(messages.slice(0, until));

    return [...left, ...messages.slice(until)];
};

const RECAP_HEAD = 'Context \u2014 this continues an earlier conversation';
const RECAP_TAIL = '\n\nNew message:\n';
const RECAP_TURNS = 6;
const RECAP_CHARS = 700;

/** So the agent picks up the thread of a conversation restored without its harness session. */
export const forkRecap = (messages: readonly ChatMessage[]): string | null => {
    const lines = messages
        .filter((message) => message.text.trim())
        .slice(-RECAP_TURNS * 2)
        .map((message) => {
            const text = message.text.replace(/\s+/g, ' ').trim();

            return `${message.role === 'user' ? 'User' : 'Assistant'}: ${
                text.length > RECAP_CHARS ? `${text.slice(0, RECAP_CHARS)}\u2026` : text
            }`;
        });

    return lines.length === 0
        ? null
        : `${RECAP_HEAD} (summary of the transcript so far):\n${lines.join('\n')}${RECAP_TAIL}`;
};

// The positions of the prompts saved before prompts recorded their turn: those with no turn that
// come before the first prompt with one. A page saves a prompt whose turn has not arrived last, so
// one ahead of a keyed prompt predates keying. A fork with inherited messages was made since, so it
// has none.
const unkeyedPrompts = (messages: readonly ChatMessage[]): number[] => {
    if (messages.some((message) => message.inherited)) {
        return [];
    }

    const keyed = messages.findIndex(
        (message) => isOwnPrompt(message) && message.harnessTurn !== undefined,
    );

    return [...messages.entries()].flatMap(([at, message]) =>
        isOwnPrompt(message) && message.harnessTurn === undefined && (keyed === -1 || at < keyed)
            ? [at]
            : [],
    );
};

/** A save from before keying whose first state read failed can have gained keyed turns since. */
export const isUnkeyedSave = (messages: readonly ChatMessage[]): boolean =>
    unkeyedPrompts(messages).length > 0;

export type RecordedPrompt = {
    turn_index: number;
    user_message: string;
    card_change?: CardChangeMark | null;
};

const ANSWER_HEAD = '\n(then: ';

const recordsText = (recorded: string, text: string): boolean =>
    recorded === text || recorded.startsWith(`${text}${ANSWER_HEAD}`);

export const withoutAnswers = (recorded: string): string => recorded.split(ANSWER_HEAD)[0];

// A page shows a chip's prompt as its action or, in an older save, as the option's bare label.
const CHIP_ACTIONS = ['Count as ', 'Switch to '];

const chipLabels = (text: string): string[] => [
    text,
    ...CHIP_ACTIONS.filter((action) => text.startsWith(action)).map((action) =>
        text.slice(action.length),
    ),
];

// The harness records a chip's turn as `count {label}` for the option the chip moved to.
const recordsPrompt = (recorded: string, text: string): boolean =>
    recordsText(recorded, text) ||
    chipLabels(text).some((label) => recordsText(recorded, `count ${label}`));

const sameEdit = (a: ChangeEdit, b: ChangeEdit): boolean =>
    a.card === b.card && a.row === b.row && a.role === b.role;

// A card change prompt shows the pick (`Uganda`) while the harness records another sentence, so the
// two match on the card, row and role.
const recordsOwnPrompt = (
    turn: RecordedPrompt,
    message: Extract<ChatMessage, { role: 'user' }>,
): boolean =>
    message.edit && turn.card_change
        ? sameEdit(message.edit, editOfMark(turn.card_change))
        : recordsPrompt(turn.user_message, message.text);

export const afterRecap = (recorded: string): string | null => {
    if (!recorded.startsWith(RECAP_HEAD)) {
        return null;
    }

    const at = recorded.indexOf(RECAP_TAIL);

    return at === -1 ? null : recorded.slice(at + RECAP_TAIL.length);
};

/**
 * Keys a save from before prompts recorded their turn against `turns`, every turn its harness
 * session has. Only those prompts are keyed, against the unmatched turns before the first turn a
 * prompt has, and only where the match is unambiguous:
 *
 * - A turn and a prompt that match only each other pair, in order. A fork's first turn matches on
 *   its recap and the prompt's text, or else on the text after the recap when only one prompt has
 *   it.
 * - Between two such pairs, prompts and turns of equal number whose texts match one for one pair in
 *   order.
 *
 * When the session's first turn opened with a recap, the messages before its prompt become
 * `inherited`. Every other prompt left without a turn is marked `unkeyed`, so it numbers no turn,
 * and the turns it may have been are merged in from the harness's record (`ensureTurn`).
 */
export const keyUnkeyedSave = (
    messages: ChatMessage[],
    turns: readonly RecordedPrompt[],
): ChatMessage[] => {
    const unkeyed = new Set(unkeyedPrompts(messages));

    if (unkeyed.size === 0) {
        return messages;
    }

    const held = promptTurns(messages);
    const firstHeld = Math.min(...held.values());
    const taken = new Set(held.values());
    const ordered = turns
        .filter((turn) => turn.turn_index < firstHeld && !taken.has(turn.turn_index))
        .sort((a, b) => a.turn_index - b.turn_index);
    const prompts = [...messages.entries()].filter(([at]) => unkeyed.has(at));
    const first = ordered[0];
    const forked = first?.turn_index === 1 && afterRecap(first.user_message) !== null;

    const matches = ordered.map((turn) => {
        if (turn === first && forked) {
            const exact = prompts.flatMap(([at, message], k) => {
                const recap = forkRecap(messages.slice(0, at));

                return recap !== null && recordsText(turn.user_message, `${recap}${message.text}`)
                    ? [k]
                    : [];
            });

            if (exact.length > 0) {
                return exact;
            }

            const after = afterRecap(turn.user_message) ?? '';

            return prompts.flatMap(([, message], k) =>
                recordsText(after, message.text) ? [k] : [],
            );
        }

        return prompts.flatMap(([, message], k) =>
            message.role === 'user' && recordsOwnPrompt(turn, message) ? [k] : [],
        );
    });

    const pairs: [number, number][] = [];

    for (const [t, candidates] of matches.entries()) {
        const k = candidates[0];

        if (
            candidates.length === 1 &&
            k !== undefined &&
            matches.filter((other) => other.includes(k)).length === 1 &&
            (pairs.at(-1)?.[1] ?? -1) < k
        ) {
            pairs.push([t, k]);
        }
    }

    const filled: [number, number][] = [];
    const bounds: [number, number][] = [[-1, -1], ...pairs, [ordered.length, prompts.length]];

    for (let b = 0; b + 1 < bounds.length; b += 1) {
        const [t0, k0] = bounds[b]!;
        const [t1, k1] = bounds[b + 1]!;
        const width = t1 - t0 - 1;

        if (
            width > 0 &&
            width === k1 - k0 - 1 &&
            Array.from({ length: width }, (_, i) =>
                matches[t0 + 1 + i]!.includes(k0 + 1 + i),
            ).every(Boolean)
        ) {
            for (let i = 0; i < width; i += 1) {
                filled.push([t0 + 1 + i, k0 + 1 + i]);
            }
        }

        if (b + 1 < bounds.length - 1) {
            filled.push(bounds[b + 1]!);
        }
    }

    const turnAt = new Map(
        filled.map(([t, k]) => [prompts[k]![0], ordered[t]!.turn_index] as const),
    );
    const firstOwn = forked
        ? [...turnAt].find(([, turn]) => turn === first.turn_index)?.[0]
        : undefined;

    return messages.map((message, at): ChatMessage => {
        if (firstOwn !== undefined && at < firstOwn) {
            return { ...message, inherited: true };
        }

        if (message.role !== 'user' || !unkeyed.has(at)) {
            return message;
        }

        const turn = turnAt.get(at);

        return turn === undefined
            ? { ...message, unkeyed: true }
            : { ...message, harnessTurn: turn };
    });
};

/**
 * Unchanged when that prompt has another turn, so a stream never moves a turn from the prompt the
 * harness confirmed for it.
 */
export const withHarnessTurn = (
    messages: ChatMessage[],
    turn: number,
    index: number,
): ChatMessage[] => {
    const at = messages.findLastIndex((message) => isOwnPrompt(message) && message.turn === turn);
    const prompt = messages[at];

    if (
        prompt?.role !== 'user' ||
        prompt.harnessTurn !== undefined ||
        [...promptTurns(messages).values()].includes(index)
    ) {
        return messages;
    }

    return messages.map((message, other) =>
        other === at ? { ...prompt, harnessTurn: index } : message,
    );
};

/**
 * The transcript with harness turn `index`. When no prompt has it, `userMessage` and an empty reply
 * go before the first prompt of a later turn, else last. A turn the record marks as a card change
 * gets the prompt's `edit` mark.
 */
export const ensureTurn = (
    messages: ChatMessage[],
    index: number,
    userMessage: string,
    turn: number,
    cardChange?: CardChangeMark | null,
): ChatMessage[] => {
    const turns = [...promptTurns(messages)];

    if (turns.some(([, held]) => held === index)) {
        return messages;
    }

    const at = turns.find(([, held]) => held > index)?.[0] ?? messages.length;

    return [
        ...messages.slice(0, at),
        {
            role: 'user',
            text: userMessage,
            harnessTurn: index,
            turn,
            ...(cardChange ? { edit: editOfMark(cardChange) } : {}),
        },
        { role: 'bot', text: '' },
        ...messages.slice(at),
    ];
};

export const UNSENT_NOTE = '_This message was not sent._';

/**
 * The transcript against a state read whose turns, closed and open, are `turns`. Each prompt saved
 * before its stream named its turn takes the first later turn whose record is its
 * (`recordsOwnPrompt`), within the turns between those the prompts around it have. A turn a prompt
 * passes over is another tab's, which the merge inserts. Another tab's turn with the same text can
 * pair with the page's prompt, which then shows that turn's reply.
 *
 * Any other prompt with no turn is one the harness lacks: it is marked `unkeyed`, and an empty
 * reply says it was not sent.
 */
export const withReadPrompts = (
    messages: ChatMessage[],
    turns: readonly RecordedPrompt[],
): ChatMessage[] => {
    const held = [...promptTurns(messages)];
    const ordered = [...turns].sort((a, b) => a.turn_index - b.turn_index);
    const confirmed = new Map<number, number>();
    const unsent = new Set<number>();
    let after = 0;

    for (const [at, message] of messages.entries()) {
        if (!isOwnPrompt(message)) {
            continue;
        }

        if (message.harnessTurn !== undefined) {
            after = Math.max(after, message.harnessTurn);
            continue;
        }

        const before = held.find(([other]) => other > at)?.[1] ?? Infinity;
        const match = ordered.find(
            (turn) =>
                turn.turn_index > after &&
                turn.turn_index < before &&
                (recordsOwnPrompt(turn, message) ||
                    (turn.turn_index === 1 &&
                        recordsText(afterRecap(turn.user_message) ?? '', message.text))),
        );

        if (match === undefined) {
            unsent.add(at);
        } else {
            confirmed.set(at, match.turn_index);
            after = match.turn_index;
        }
    }

    if (confirmed.size === 0 && unsent.size === 0) {
        return messages;
    }

    const replies = new Set(
        [...unsent].flatMap((at) => {
            const next = messages.findIndex((message, other) => other > at && isPrompt(message));
            const reply = messages
                .slice(at + 1, next === -1 ? messages.length : next)
                .findLastIndex((message) => message.role === 'bot');

            return reply === -1 ? [] : [at + 1 + reply];
        }),
    );

    return messages.map((message, at): ChatMessage => {
        const turn = confirmed.get(at);

        if (message.role === 'user' && turn !== undefined) {
            return { ...message, harnessTurn: turn };
        }

        if (message.role === 'user' && unsent.has(at)) {
            return { ...message, unkeyed: true };
        }

        if (message.role === 'bot' && replies.has(at) && !message.text) {
            return { ...message, text: UNSENT_NOTE };
        }

        return message;
    });
};

/** -1 when no prompt opened turn `index` or it has no reply yet. */
export const turnReplyAt = (messages: readonly ChatMessage[], index: number): number => {
    const prompt = [...promptTurns(messages)].findLast(([, turn]) => turn === index)?.[0];

    if (prompt === undefined) {
        return -1;
    }

    const next = messages.findIndex((message, at) => at > prompt && isPrompt(message));
    const reply = messages
        .slice(prompt + 1, next === -1 ? messages.length : next)
        .findLastIndex((message) => message.role === 'bot');

    return reply === -1 ? -1 : prompt + 1 + reply;
};

/**
 * The reply a stream opened for page turn `turn` writes into, so a held turn's stream keeps to it
 * when a later prompt follows. With no prompt stamped `turn`, the last bot message.
 */
export const pageTurnReplyAt = (messages: readonly ChatMessage[], turn: number): number => {
    const prompt = messages.findLastIndex(
        (message) => message.role === 'user' && isPrompt(message) && message.turn === turn,
    );

    if (prompt === -1) {
        return messages.findLastIndex((message) => message.role === 'bot');
    }

    const next = messages.findIndex((message, at) => at > prompt && isPrompt(message));
    const reply = messages
        .slice(prompt + 1, next === -1 ? messages.length : next)
        .findLastIndex((message) => message.role === 'bot');

    return reply === -1 ? -1 : prompt + 1 + reply;
};

export const withReplyAt = (
    messages: ChatMessage[],
    at: number,
    fn: (reply: Extract<ChatMessage, { role: 'bot' }>) => ChatMessage,
): ChatMessage[] => {
    const reply = messages[at];

    return reply?.role === 'bot'
        ? messages.map((message, other) => (other === at ? fn(reply) : message))
        : messages;
};

/** The answer goes before the turn's reply, which the resumed stream goes on writing into. */
export const withAnswer = (
    messages: ChatMessage[],
    text: string,
    at: number = messages.length - 1,
    asked?: string,
): ChatMessage[] => {
    const answer: ChatMessage = { role: 'user', text, answer: true, ...(asked && { asked }) };

    return messages[at]?.role === 'bot'
        ? [...messages.slice(0, at), answer, ...messages.slice(at)]
        : [...messages, answer];
};

/**
 * Each prompt goes with every message up to the next prompt, so the turn's reply stays the turn's.
 */
export const withoutUnsentQuestion = (
    messages: ChatMessage[],
    turnIndex: number,
): ChatMessage[] => {
    const unsent = (message: ChatMessage) =>
        message.role === 'user' &&
        message.fromNewQuestion === turnIndex &&
        message.harnessTurn === undefined &&
        !message.refunded &&
        !message.inherited;
    let dropping = false;
    const kept = messages.filter((message) => {
        if (isPrompt(message)) {
            dropping = unsent(message);
        }

        return !dropping;
    });

    return kept.length === messages.length ? messages : kept;
};

const sentForQuestion = (message: ChatMessage, turnIndex: number): boolean =>
    message.role === 'user' &&
    message.fromNewQuestion === turnIndex &&
    message.harnessTurn === undefined &&
    !message.inherited;

export const offeredQuestionPageTurns = (
    messages: readonly ChatMessage[],
    turnIndex: number,
): number[] =>
    messages.flatMap((message) =>
        message.role === 'user' &&
        message.turn !== undefined &&
        isPrompt(message) &&
        sentForQuestion(message, turnIndex)
            ? [message.turn]
            : [],
    );

/**
 * Every prompt sent for the question that opened no turn goes, with the messages up to the next
 * prompt, and the turn's reply offers the question as a follow-up.
 */
export const withOfferedQuestion = (
    messages: ChatMessage[],
    turnIndex: number,
    text: string,
): ChatMessage[] => {
    let dropping = false;
    const kept = messages.filter((message) => {
        if (isPrompt(message)) {
            dropping = sentForQuestion(message, turnIndex);
        }

        return !dropping;
    });
    const at = turnReplyAt(kept, turnIndex);
    const reply = kept[at];

    if (reply?.role !== 'bot') {
        return kept.length === messages.length ? messages : kept;
    }

    return kept.map((message, other) =>
        other === at
            ? {
                  ...reply,
                  followups: reply.followups?.includes(text)
                      ? reply.followups
                      : [...(reply.followups ?? []), text],
                  newQuestion: text,
              }
            : message,
    );
};

export const offeredQuestionTurn = (
    messages: readonly ChatMessage[],
    text: string,
): number | undefined => {
    const last = messages.at(-1);

    if (last?.role !== 'bot' || last.newQuestion?.trim() !== text.trim()) {
        return undefined;
    }

    const prompt = messages.findLastIndex(isPrompt);

    return promptTurns(messages).get(prompt);
};

/**
 * For a prompt the page could not send itself. `turnIndex` is null for a turn the stream did not
 * name.
 */
export const withFollowup = (
    messages: ChatMessage[],
    turnIndex: number | null,
    prompt: string,
): ChatMessage[] => {
    const at =
        turnIndex === null
            ? messages.findLastIndex((message) => message.role === 'bot')
            : turnReplyAt(messages, turnIndex);
    const reply = messages[at];

    if (reply?.role !== 'bot' || reply.followups?.includes(prompt)) {
        return messages;
    }

    return messages.map((message, other) =>
        other === at ? { ...reply, followups: [...(reply.followups ?? []), prompt] } : message,
    );
};

export const NEW_QUESTION_NOTE = '_Taken as a new question._';

/**
 * The turn's empty reply says so, and the typed text leaves the turn, since the next turn opens
 * with it.
 */
export const withNewQuestion = (
    messages: ChatMessage[],
    question: string,
    at: number = messages.length - 1,
): ChatMessage[] => {
    const reply = messages[at];

    if (reply?.role !== 'bot') {
        return messages;
    }

    const typed = messages[at - 1];
    const from =
        at > 0 && typed?.role === 'user' && typed.answer && typed.text === question ? at - 1 : at;

    return [
        ...messages.slice(0, from),
        reply.text ? reply : { ...reply, text: NEW_QUESTION_NOTE },
        ...messages.slice(at + 1),
    ];
};

/**
 * The index of the message a share mark follows: the one before the first user message the share
 * did not have, else the last. An answer can go in before a paused turn's reply, so a message count
 * would drift. A turn stamped after the share that a state read placed among the turns the share
 * had does not count, so a recovered turn leaves the mark where it was. Marks saved without
 * `userMessages` keep their message count.
 */
export const shareMarkAfter = (messages: ChatMessage[], mark: ShareMark): number => {
    if (mark.userMessages === undefined) {
        return mark.messageIndex - 1;
    }

    let users = 0;
    let later = false;

    for (const [index, message] of messages.entries()) {
        if (message.role !== 'user') {
            continue;
        }

        if (isPrompt(message)) {
            later =
                mark.turnCount !== undefined &&
                message.turn !== undefined &&
                message.turn > mark.turnCount;
        }

        if (users === mark.userMessages) {
            return index - 1;
        }

        if (!later) {
            users += 1;
        }
    }

    return messages.length - 1;
};
