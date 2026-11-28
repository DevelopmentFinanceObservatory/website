'use client';

import { type RefObject, useCallback, useEffect, useRef, useState } from 'react';

import { scrollerOf } from './board';
import { cardPressAction } from './cardPress';

/**
 * Grab-the-background panning: the empty sheet drags the view up and down,
 * and so do the cards wherever cardPress.ts says a press pans (touch on card
 * content, any card on a read-only canvas). The view eases
 * toward the grab point viscously while held, and glides out on decaying
 * momentum after release. `flyTo` scrolls smoothly to a board height,
 * killing any lingering glide first (its frame loop would fight the flight).
 */
const PAN_FOLLOW = 0.25;
const PAN_DECAY = 0.92;

export const usePan = (boardRef: RefObject<HTMLDivElement | null>) => {
    const [panning, setPanning] = useState(false);
    // Pointer + scroll offsets at pan start, the eased target while held,
    // and the glide velocity after release.
    const startRef = useRef<{ y: number; top: number } | null>(null);
    const targetRef = useRef<number | null>(null);
    const velRef = useRef(0);
    const rafRef = useRef(0);
    // Distinguishes a plain click on the sheet (→ test shockwave) from the
    // tail end of a pan — and remembers whether the press landed on a card
    // (pointer capture retargets the click to the board, so the click's own
    // target can't tell).
    const movedRef = useRef(false);
    const fromCardRef = useRef(false);

    useEffect(() => () => cancelAnimationFrame(rafRef.current), []);

    const frame = () => {
        const scroller = scrollerOf(boardRef);

        if (!scroller) {
            rafRef.current = 0;

            return;
        }

        const target = targetRef.current;

        if (target !== null) {
            const nextY = scroller.scrollTop + (target - scroller.scrollTop) * PAN_FOLLOW;

            velRef.current = nextY - scroller.scrollTop;
            scroller.scrollTo({ top: nextY });
        } else {
            velRef.current *= PAN_DECAY;

            if (Math.abs(velRef.current) < 0.3) {
                rafRef.current = 0;

                return;
            }

            scroller.scrollBy({ top: velRef.current });
        }

        rafRef.current = requestAnimationFrame(frame);
    };

    const startPan = (event: React.PointerEvent<HTMLDivElement>) => {
        // Interactive bits on the sheet (beacons, inputs) keep the pointer to
        // themselves; on a card, the card's press decision rules.
        const card = cardPressAction(event);

        if (
            (card !== null && card !== 'pan') ||
            (event.target as HTMLElement).closest(
                'button, a, input, textarea, select, [data-beacon]',
            )
        ) {
            return;
        }

        event.preventDefault();

        // A press on a chart's canvas is NOT captured: capture would retarget
        // the tap's `click` to the board and Chart.js would never see it (its
        // touch tooltip rides on click). The pan still runs off the bubbling
        // moves; it only loses the pointer if it leaves the board mid-pan.
        if (!(event.target as HTMLElement).closest('canvas')) {
            event.currentTarget.setPointerCapture(event.pointerId);
        }

        const scroller = scrollerOf(boardRef);

        startRef.current = { y: event.clientY, top: scroller?.scrollTop ?? 0 };
        movedRef.current = false;
        fromCardRef.current = !!(event.target as HTMLElement).closest('article');
        targetRef.current = startRef.current.top;
        velRef.current = 0;
        setPanning(true);
        cancelAnimationFrame(rafRef.current);
        rafRef.current = requestAnimationFrame(frame);
    };

    const movePan = (event: React.PointerEvent) => {
        const start = startRef.current;

        if (start) {
            if (Math.abs(event.clientY - start.y) > 5) {
                movedRef.current = true;
            }

            targetRef.current = Math.max(0, start.top - (event.clientY - start.y));
        }
    };

    const endPan = () => {
        if (!startRef.current) {
            return;
        }

        // The frame loop keeps running on momentum until it dies down.
        startRef.current = null;
        targetRef.current = null;
        setPanning(false);
    };

    // Kill a lingering glide (before a programmatic smooth scroll).
    const stopGlide = useCallback(() => {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = 0;
        velRef.current = 0;
    }, []);

    // Fly the view so that board height `cy` sits in the middle. `_cx` and
    // `_viewWidth` are unused; Whiteboard.tsx still passes them.
    const flyTo = (_cx: number, cy: number, _viewWidth: number, viewHeight: number) => {
        stopGlide();
        scrollerOf(boardRef)?.scrollTo({ top: cy - viewHeight / 2, behavior: 'smooth' });
    };

    return {
        panning,
        startPan,
        movePan,
        endPan,
        stopGlide,
        flyTo,
        isPanning: () => startRef.current !== null,
        // For the board's click handler: was this a pan, and did it start on
        // a card?
        panMoved: () => movedRef.current,
        panFromCard: () => fromCardRef.current,
    };
};
