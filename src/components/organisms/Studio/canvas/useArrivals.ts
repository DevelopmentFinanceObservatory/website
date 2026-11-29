'use client';

import { type RefObject, useEffect, useRef } from 'react';

import { arrivalToShow } from './blocks';
import { scrollerOf, scrollView } from './board';
import type { Rect, Slot, Slots } from './layout';

type UseArrivalsArgs = {
    boardRef: RefObject<HTMLDivElement | null>;
    slots: Slots;
    origin: { x: number; y: number };
    CELL: number;
    spawnWave: (centerCol: number, centerRow: number, exclude?: Rect) => void;
    // The user is mid-drag / mid-pan: the view must not jump under them.
    busy: () => boolean;
    // A card that took its placeholder's place (useSlots' `claimed`). The
    // placeholder marked the place, so neither the wave nor the view moves
    // for it.
    quiet?: (id: string) => boolean;
    // Where the view goes for the card shown, in place of the minimal scroll
    // below: null leaves it. Reads the batch's ids to tell a new answer.
    placeView?: (
        shown: Slot,
        fresh: ReadonlySet<string>,
        scroller: HTMLElement,
    ) => ScrollToOptions | null;
};

/**
 * Every freshly placed card, except one that took its placeholder's place
 * (`quiet`), announces itself: the surrounding grid cells
 * flare in a sweep, and the view scrolls (smoothly, minimally) until the
 * card sits comfortably inside, or to where `placeView` puts it, unless
 * the user is busy dragging or panning right now. Runs post-commit, so the
 * sheet has already grown and the scroll bounds are real.
 */
export const useArrivals = ({
    boardRef,
    slots,
    origin,
    CELL,
    spawnWave,
    busy,
    quiet,
    placeView,
}: UseArrivalsArgs) => {
    const seenRef = useRef<Set<string>>(new Set());

    useEffect(() => {
        const fresh = Object.entries(slots).filter(
            ([id, slot]) => !slot.leaving && !seenRef.current.has(id),
        );

        for (const [id] of fresh) {
            seenRef.current.add(id);
        }

        const newest = arrivalToShow(fresh, ([id]) => !!quiet?.(id))?.[1];

        if (!newest) {
            return;
        }

        spawnWave(newest.col + newest.w / 2, newest.row + newest.h / 2, newest);

        const scroller = scrollerOf(boardRef);

        if (!scroller || busy()) {
            return;
        }

        if (placeView) {
            const target = placeView(newest, new Set(fresh.map(([id]) => id)), scroller);

            if (target) {
                scrollView(scroller, target);
            }

            return;
        }

        const margin = 40;
        const y = origin.y + newest.row * CELL;
        const cardBottom = y + newest.h * CELL;
        let top = scroller.scrollTop;

        if (y < top + margin) {
            top = Math.max(0, y - margin);
        } else if (cardBottom > top + scroller.clientHeight - margin) {
            top = cardBottom + margin - scroller.clientHeight;
        }

        if (top !== scroller.scrollTop) {
            scroller.scrollTo({ top, behavior: 'smooth' });
        }
        // spawnWave, busy, quiet and placeView are rebuilt each render and read
        // that render's state. Slots and the origin are the trigger.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [slots, origin]);
};
