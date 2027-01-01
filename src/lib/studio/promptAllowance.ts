/** A prompt is one turn (POST /api/studio/turn). The proxy meters both allowances per UTC day. */

import type { PromptSource } from './wire.ts';

export const GUEST_PROMPTS = 5;

/** Server only; a page passes the number to the browser. Throws on a value that is not a whole
 *  number of at least 1. */
export const guestPromptAllowance = (value = process.env.STUDIO_GUEST_PROMPTS): number => {
    if (!value?.trim()) return GUEST_PROMPTS;

    const prompts = Number(value);

    if (!Number.isSafeInteger(prompts) || prompts < 1) {
        throw new Error('STUDIO_GUEST_PROMPTS must be a whole number of at least 1');
    }

    return prompts;
};

// As the UTC day and its count (`2026-10-12 3`). The proxy has the real allowance; this count
// decides when the guest wall goes up and whether Get Data moves a guest to Studio.
export const GUEST_PROMPTS_KEY = 'dfo-guest-prompts';

const dayOf = (now: Date): string => now.toISOString().slice(0, 10);

export const guestPromptsUsed = (storage: Pick<Storage, 'getItem'>, now = new Date()): number => {
    const [day, count] = (storage.getItem(GUEST_PROMPTS_KEY) ?? '').split(' ');

    return day === dayOf(now) ? Number(count) || 0 : 0;
};

/** `delta` may be negative, and the count never goes below 0. A browser that blocks storage keeps
 *  no count, since the proxy still meters the guest's allowance. */
export const addGuestPrompts = (
    storage: () => Pick<Storage, 'getItem' | 'setItem'>,
    delta: number,
    now = new Date(),
): void => {
    try {
        const store = storage();

        const used = Math.max(0, guestPromptsUsed(store, now) + delta);

        store.setItem(GUEST_PROMPTS_KEY, `${dayOf(now)} ${used}`);
    } catch {}
};

export const guestOutOfPrompts = ({
    guest,
    used,
    allowance,
}: {
    guest: boolean;
    used: number;
    allowance: number;
}): boolean => guest && used >= allowance;

// Shared by every account on one inbox.
export const USER_DAILY_PROMPTS = 75;

export type PromptIntent =
    'new' | 'follow_up' | 'edit' | 'apply_choice' | 'apply_unit' | 'apply_years' | 'apply_places';

export type PromptEvent = {
    turn: number;
    intent: PromptIntent;
    length?: number;
    guest: boolean;
    source?: PromptSource;
};

/** Null when a guest has no free prompt left. `queued` prompts count towards the limit. */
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
