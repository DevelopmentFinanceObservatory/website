/** The chips a `suggestions` frame offers after an answer: prompt follow-ups, sent as the user's
 *  next message, and `apply_choice` chips, which switch a scope choice of the answer's readings, or
 *  how its flow is counted, in one turn. */

import type { ChatMessage } from '@/components/organisms/Studio/hooks/useChat';

import type { StreamRefusal } from './studioClient';
import type { ApplyChoiceSuggestion, StudioFrame } from './wire';

type SuggestionItems = Extract<StudioFrame, { event: 'suggestions' }>['items'];

export const splitSuggestions = (
    items: SuggestionItems,
): { followups: string[]; chips: ApplyChoiceSuggestion[] } => {
    const followups: string[] = [];
    const chips: ApplyChoiceSuggestion[] = [];

    for (const item of items) {
        if ('kind' in item) {
            if (item.kind === 'apply_choice') {
                chips.push(item);
            }
        } else {
            followups.push(item.prompt);
        }
    }

    return { followups, chips };
};

export const isCountChoice = (choiceId: string): boolean => choiceId.endsWith(':count');

/** The harness sends the option's bare label, which on its own reads as the basis of the answer
 *  above it. */
export const chipAction = (chip: ApplyChoiceSuggestion): string =>
    isCountChoice(chip.choice_id) ? `Count as ${chip.label}` : `Switch to ${chip.label}`;

export const chipLine = (chip: ApplyChoiceSuggestion): string =>
    isCountChoice(chip.choice_id) ? `Counting as ${chip.label}` : `Switching to ${chip.label}`;

export const chipKey = (chip: ApplyChoiceSuggestion): string =>
    `${chip.spec_id} ${chip.choice_id} ${chip.option_id}`;

const sameChip = (a: ApplyChoiceSuggestion, b: ApplyChoiceSuggestion): boolean =>
    chipKey(a) === chipKey(b);

/** For a conversation restored without its harness session, such as a fork of a share, since the
 *  harness has none of the answers that offered the chips. */
export const withoutChips = (messages: ChatMessage[]): ChatMessage[] =>
    messages.map((message) => {
        if (message.role !== 'bot' || !message.chips) {
            return message;
        }

        const rest = { ...message };

        delete rest.chips;

        return rest;
    });

export const chipRefusalDetail = (refusal: StreamRefusal): string | null =>
    refusal.status === 422 && refusal.error?.pointer === '/apply_choice'
        ? refusal.error.detail
        : null;

/** The reply the click opened says why the chip was refused, and takes the answer's other chips and
 *  follow-ups, so the user can pick another. `messages` must end with the clicked chip's action and
 *  its empty reply. */
export const withRefusedChip = (
    messages: ChatMessage[],
    chip: ApplyChoiceSuggestion,
    detail: string,
): ChatMessage[] => {
    const reply = messages.at(-1);
    const answer = messages.at(-3);

    if (reply?.role !== 'bot') {
        return messages;
    }

    const offered = answer?.role === 'bot' ? answer : null;
    const chips = (offered?.chips ?? []).filter((other) => !sameChip(other, chip));

    return [
        ...messages.slice(0, -1),
        {
            ...reply,
            text: `_${detail}_`,
            ...(offered?.followups?.length && { followups: offered.followups }),
            ...(chips.length > 0 && { chips }),
        },
    ];
};
