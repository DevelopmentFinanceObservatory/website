/** What the chat keeps when the page leaves a conversation's harness session. */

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
 * What the lost session offered goes with it: chips, unit offers, and a waiting plan or question.
 */
export const sessionLeftChat = (prev: ChatState, turn?: number): ChatState => ({
    ...prev,
    messages: withoutChips(withSessionLeft(prev.messages, turn)),
    widgets: withoutCardOffers(prev.widgets),
    plan: null,
    clarify: null,
});

// The harness never ran these turns, and the user sends a refused prompt again, so a recap with one
// would say it twice.
const withoutRefundedTurns = (messages: readonly ChatMessage[]): ChatMessage[] => {
    let dropping = false;

    return messages.filter((message) => {
        if (isPrompt(message)) {
            dropping = isRefundedPrompt(message);
        }

        return !dropping;
    });
};

export type SessionRecap = { text: string; questions: string[] };

// The harness names the session from them.
const RECAP_QUESTIONS = 10;

/**
 * Stops before the prompt of page turn `refused`, which found the session gone: the user sends it
 * again.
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
                  .filter(
                      (message) =>
                          isPrompt(message) && !('edit' in message) && !('chip' in message),
                  )
                  .map((message) => withoutAnswers(message.text).trim())
                  .filter(Boolean)
                  .slice(-RECAP_QUESTIONS),
          };
};
