/**
 * How many Studio prompts a person may send. A prompt is one turn
 * (POST /api/studio/turn). The proxy meters both allowances per UTC day
 * (src/lib/studio/spendPrompt); the guest wall (GuestWall) shows the guest
 * count.
 */

import type { PromptSource } from './wire.ts';

// Free prompts a day for a signed-out visitor, per network address, where the
// deployment sets no other number (guestPromptAllowance).
export const GUEST_PROMPTS = 5;

/** The free prompts a day this deployment gives a guest: STUDIO_GUEST_PROMPTS,
 *  or GUEST_PROMPTS when it is unset. Server only; a page passes the number to
 *  the browser. Throws on a value that is not a whole number of at least 1. */
export const guestPromptAllowance = (value = process.env.STUDIO_GUEST_PROMPTS): number => {
    if (!value?.trim()) return GUEST_PROMPTS;

    const prompts = Number(value);

    if (!Number.isSafeInteger(prompts) || prompts < 1) {
        throw new Error('STUDIO_GUEST_PROMPTS must be a whole number of at least 1');
    }

    return prompts;
};

// The localStorage key under which Studio counts a guest's prompts in this
// browser, as the UTC day and the day's count (`2026-10-12 3`). The proxy holds
// the real allowance; this count decides when the guest wall goes up and
// whether Get Data moves a guest to Studio.
export const GUEST_PROMPTS_KEY = 'dfo-guest-prompts';

const dayOf = (now: Date): string => now.toISOString().slice(0, 10);

/** The guest prompt count `storage` holds under GUEST_PROMPTS_KEY for the UTC
 *  day of `now`, 0 when it holds none. A count of another day, or one stored
 *  without a day, reads 0. */
export const guestPromptsUsed = (storage: Pick<Storage, 'getItem'>, now = new Date()): number => {
    const [day, count] = (storage.getItem(GUEST_PROMPTS_KEY) ?? '').split(' ');

    return day === dayOf(now) ? Number(count) || 0 : 0;
};

/** Add `delta` prompts, which may be negative, to the guest count of the UTC
 *  day of `now` that the storage `storage` returns holds under
 *  GUEST_PROMPTS_KEY, never taking it below 0. A browser that blocks storage
 *  keeps no count, since the proxy still meters the guest's allowance. */
export const addGuestPrompts = (
    storage: () => Pick<Storage, 'getItem' | 'setItem'>,
    delta: number,
    now = new Date(),
): void => {
    try {
        const store = storage();

        const used = Math.max(0, guestPromptsUsed(store, now) + delta);

        store.setItem(GUEST_PROMPTS_KEY, `${dayOf(now)} ${used}`);
    } catch {
        // Blocked storage: nothing to count in.
    }
};

/** Whether a guest has no free prompt left of `allowance`, having spent or
 *  queued `used`. Always false for a signed-in user. */
export const guestOutOfPrompts = ({
    guest,
    used,
    allowance,
}: {
    guest: boolean;
    used: number;
    allowance: number;
}): boolean => guest && used >= allowance;

// Prompts a day for a signed-in user, shared by every account on one inbox.
export const USER_DAILY_PROMPTS = 75;

/** What a Studio prompt asks: the first question, a follow-up, an edit of a
 *  card, a clicked `apply_choice` chip, or a card's change of unit, years or
 *  places. */
export type PromptIntent =
    'new' | 'follow_up' | 'edit' | 'apply_choice' | 'apply_unit' | 'apply_years' | 'apply_places';

export type PromptEvent = {
    turn: number;
    intent: PromptIntent;
    length?: number;
    guest: boolean;
    source?: PromptSource;
};

/**
 * The `studio.prompt` event for a prompt about to be sent, or null when a
 * guest has no free prompt left for it. `used` is the guest's prompts spent
 * so far, `queued` the prompts waiting behind the running turn (they hold
 * their place in the limit), and `sent` the prompts in the transcript.
 * `length` is the typed text's length; a chip has none. `source` names
 * the example a picked question came from, and a typed question has none.
 */
export const promptEvent = ({
    guest,
    allowance,
    used,
    queued,
    sent,
    intent,
    length,
    source,
}: {
    guest: boolean;
    allowance: number;
    used: number;
    queued: number;
    sent: number;
    intent?: PromptIntent;
    length?: number;
    source?: PromptSource;
}): PromptEvent | null =>
    guestOutOfPrompts({ guest, used: used + queued, allowance })
        ? null
        : {
              turn: sent + queued + 1,
              intent: intent ?? (sent === 0 ? 'new' : 'follow_up'),
              ...(length !== undefined && { length }),
              guest,
              ...(source && { source }),
          };
