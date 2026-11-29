// Relative .ts imports, so the node test runner loads this module as it is.
import type { Widget } from '../../../../lib/chat/widgets.ts';
import type { Rect, Slots } from './layout.ts';

/**
 * The view's arithmetic for the Prompt layout, read off the derived rects
 * (`useSlots`): which cards a question's answer holds, the top row of an
 * answer's cards, and the scroll that shows a span clear of the prompt.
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

/**
 * The top row of the block a fresh arrival belongs to, and whether the block
 * is new: no card of its question was on the sheet before this batch.
 */
export const arrivalBlock = (
    newest: Rect & { widget: Widget },
    slots: Slots,
    fresh: ReadonlySet<string>,
): { top: number; isNew: boolean } => {
    const turn = questionTurn(newest.widget);

    if (turn === null) {
        return { top: newest.row, isNew: true };
    }

    const own = Object.entries(slots).filter(
        ([, slot]) => !slot.leaving && questionTurn(slot.widget) === turn,
    );

    return {
        top: Math.min(newest.row, ...own.map(([, slot]) => slot.row)),
        isNew: own.every(([id]) => fresh.has(id)),
    };
};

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
 * The top row of the block a finished turn changed: the highest block holding
 * a card that landed during the turn (a live card whose id was not on the
 * sheet when the turn began, a replacement included). Null when the turn
 * landed no card.
 */
export const replyBlockTop = (slots: Slots, before: ReadonlySet<string>): number | null => {
    const landed = Object.entries(slots).filter(([id, slot]) => !slot.leaving && !before.has(id));

    if (landed.length === 0) {
        return null;
    }

    return Math.min(...landed.map(([, slot]) => arrivalBlock(slot, slots, new Set()).top));
};

/**
 * The card of a batch of arrivals the view moves to. It is the newest one
 * that is not `quiet` (seated in a placeholder the view already went to), or
 * null when every card of the batch is.
 */
export const arrivalToShow = <T>(fresh: readonly T[], quiet?: (card: T) => boolean): T | null =>
    fresh.findLast((card) => !quiet?.(card)) ?? null;
