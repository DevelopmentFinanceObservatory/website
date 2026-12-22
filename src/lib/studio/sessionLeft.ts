/**
 * What the chat keeps when the page leaves the harness session behind a
 * conversation (useChat's `leaveSession`): the harness holds no session
 * under the id, or a new one began under it.
 */

import type { ChatMessage, ChatState } from '@/components/organisms/Studio/hooks/useChat';

import { withoutCardOffers } from './cardUnit.ts';
import { withoutChips } from './chips.ts';
import {
    forkRecap,
    isPrompt,
    isRefundedPrompt,
    withoutAnswers,
    withSessionLeft,
} from './transcript.ts';

/**
 * The chat once its session is left: the transcript inherited from `turn`'s
 * prompt back (withSessionLeft), with no answer's chips and no card's unit
 * offers, since the session that offered them is gone, and no plan or
 * question card, since the pause they answer went with it.
 */
export const sessionLeftChat = (prev: ChatState, turn?: number): ChatState => ({
    ...prev,
    messages: withoutChips(withSessionLeft(prev.messages, turn)),
    widgets: withoutCardOffers(prev.widgets),
    plan: null,
    clarify: null,
});

// `messages` without the turns whose prompt was refunded: each such prompt
// and what follows it up to the next prompt. The harness never ran them, and
// the user sends a refused prompt again, so a recap carrying one would carry
// it twice.
const withoutRefundedTurns = (messages: readonly ChatMessage[]): ChatMessage[] => {
    let dropping = false;

    return messages.filter((message) => {
        if (isPrompt(message)) {
            dropping = isRefundedPrompt(message);
        }

        return !dropping;
    });
};

/** What the next turn opens a new session with: the recap its message starts
 *  with, and the questions in it the user typed, oldest first, without the
 *  replies the recap holds beside them. */
export type SessionRecap = { text: string; questions: string[] };

// The most questions sent beside a recap, which the harness reads the
// session's title from.
const RECAP_QUESTIONS = 10;

/**
 * The recap the next turn opens a new session with (forkRecap), for a
 * conversation the page left or reopened without its session. With
 * `refused`, the page turn whose request found the session gone, the recap
 * stops before that turn's prompt, since the user sends it again and the
 * recap would carry it twice. Refunded prompts and their replies stay out
 * for the same reason.
 */
export const sessionRecap = (
    messages: readonly ChatMessage[],
    refused?: number,
): SessionRecap | null => {
    const at =
        refused === undefined
            ? -1
            : messages.findLastIndex(
                  (message) =>
                      message.role === 'user' && !message.answer && message.turn === refused,
              );

    const kept = withoutRefundedTurns(at < 0 ? messages : messages.slice(0, at));
    const text = forkRecap(kept);

    return text === null
        ? null
        : {
              text,
              questions: kept
                  // A card change's words and a chip's are the page's.
                  .filter(
                      (message) =>
                          isPrompt(message) && !('edit' in message) && !('chip' in message),
                  )
                  .map((message) => withoutAnswers(message.text).trim())
                  .filter(Boolean)
                  .slice(-RECAP_QUESTIONS),
          };
};
