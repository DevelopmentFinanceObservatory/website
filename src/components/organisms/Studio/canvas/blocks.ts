// Relative .ts imports, so the node test runner loads this module as it is.
import type { Widget } from '../../../../lib/chat/widgets.ts';
import type { Rect, Slot, Slots } from './layout.ts';

/**
 * The view's arithmetic for the Prompt layout, read off the derived rects
 * (`useSlots`): which cards a question's answer holds, the rows they span, and
 * the scroll that shows a span clear of the prompt.
 */

// The Prompt sheet's cards stand this many cells in from its left and top
// edges, with as much air on the right (useBoardView's SheetFrame).
export const BLOCK_INSET = 1;

/**
 * The question a card answers: the page turn it arrived in. A text card has
 * none, and a fork's inherited card carries a turn below 1; each of those
 * arrives as a block of its own.
 */
export const questionTurn = (widget: Widget): number | null =>
    'turn' in widget && typeof widget.turn === 'number' && widget.turn >= 1 ? widget.turn : null;

/** The rows a question's cards span, and whether a card of another question
 *  stands beside the first of them (`shares`). */
export type Block = { top: number; bottom: number; shares: boolean };

/** The block `cards` form on a sheet that also holds `others`. */
export const blockOf = (cards: readonly Rect[], others: readonly Rect[]): Block => {
    const top = Math.min(...cards.map((card) => card.row));

    return {
        top,
        bottom: Math.max(...cards.map((card) => card.row + card.h)),
        shares: others.some((other) => other.row <= top && top < other.row + other.h),
    };
};

/**
 * The block a fresh arrival belongs to, and whether it is new: no card of its
 * question was on the sheet before this batch.
 */
export const arrivalBlock = (
    newest: Slot,
    slots: Slots,
    fresh: ReadonlySet<string>,
): Block & { isNew: boolean } => {
    const turn = questionTurn(newest.widget);
    const live = Object.entries(slots).filter(([, slot]) => !slot.leaving);
    const isOwn = (slot: Slot) =>
        slot.widget.id === newest.widget.id ||
        (turn !== null && questionTurn(slot.widget) === turn);
    const own = live.filter(([, slot]) => isOwn(slot));
    const others = live.filter(([, slot]) => !isOwn(slot)).map(([, slot]) => slot);

    return {
        ...blockOf([newest, ...own.map(([, slot]) => slot)], others),
        isNew: turn === null || own.every(([id]) => fresh.has(id)),
    };
};

/**
 * Whether an outline of turn `turn` marks where its answer goes: one that
 * stands, or one fading under the card that took its place. The view went to
 * it, so a card that comes then joins an answer on show. An outline fading
 * where it stood marks nothing, since its card landed elsewhere or never came.
 */
export const outlinedTurn = (
    turn: number | null,
    ghosts: readonly { turn: number; leaving: boolean; taken: boolean }[],
): boolean => ghosts.some((ghost) => ghost.turn === turn && (!ghost.leaving || ghost.taken));

/**
 * The scroll offset along one axis that shows the span `start`..`end` (board
 * px) in a view running from `scroll` for `size` px, of which the last
 * `hidden` px sit under something (the prompt). Null when the span shows
 * already. A span longer than the view shows its start, `lead` px in.
 */
export const revealOffset = ({
    start,
    end,
    scroll,
    size,
    hidden = 0,
    lead,
}: {
    start: number;
    end: number;
    scroll: number;
    size: number;
    hidden?: number;
    lead: number;
}): number | null => {
    const room = size - hidden;

    if (start >= scroll && end <= scroll + room) {
        return null;
    }

    if (start < scroll || end - start > room) {
        return Math.max(0, start - lead);
    }

    return Math.max(0, end - room);
};

/**
 * The block a finished turn changed: the highest block holding a card that
 * landed during the turn (a live card whose id was not on the sheet when the
 * turn began, a replacement included). Null when the turn landed no card.
 */
export const replyBlock = (slots: Slots, before: ReadonlySet<string>): Block | null => {
    const landed = Object.entries(slots).filter(([id, slot]) => !slot.leaving && !before.has(id));

    const [first] = landed
        .map(([, slot]) => arrivalBlock(slot, slots, new Set()))
        .toSorted((a, b) => a.top - b.top);

    return first ? { top: first.top, bottom: first.bottom, shares: first.shares } : null;
};

/**
 * The card of a batch of arrivals the view moves to. It is the newest one
 * that is not `quiet` (seated in a placeholder the view already went to), or
 * null when every card of the batch is.
 */
export const arrivalToShow = <T>(fresh: readonly T[], quiet?: (card: T) => boolean): T | null =>
    fresh.findLast((card) => !quiet?.(card)) ?? null;
