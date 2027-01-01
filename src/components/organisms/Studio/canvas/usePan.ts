'use client';

import { type RefObject, useCallback, useEffect, useRef, useState } from 'react';

import { scrollerOf } from './board';
import { cardPressAction } from './cardPress';

/**
 * Grab-the-background panning, and panning from the cards wherever cardPress.ts says a press pans.
 * The view eases toward the grab point while held and glides on after release.
 */
const PAN_FOLLOW = 0.25;
const PAN_DECAY = 0.92;

export const usePan = (boardRef: RefObject<HTMLDivElement | null>, column = false) => {
    const [panning, setPanning] = useState(false);
    const startRef = useRef<{ y: number; top: number } | null>(null);
    const targetRef = useRef<number | null>(null);
    const velRef = useRef(0);
    const rafRef = useRef(0);
    // Tells a plain click on the sheet from the end of a pan, and whether the press landed on a
    // card: pointer capture retargets the click to the board, so the click's target cannot tell.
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
        const card = cardPressAction(event, column);

        if (
            (card !== null && card !== 'pan') ||
            (event.target as HTMLElement).closest(
                'button, a, input, textarea, select, [data-beacon]',
            )
        ) {
            return;
        }

        event.preventDefault();

        // A press on a chart's canvas is not captured: capture would retarget the tap's `click` to
        // the board, and Chart.js's touch tooltip relies on that click. The pan loses the pointer
        // only if it leaves the board.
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

        startRef.current = null;
        targetRef.current = null;
        setPanning(false);
    };

    const stopGlide = useCallback(() => {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = 0;
        velRef.current = 0;
    }, []);

    const flyTo = (cy: number, viewHeight: number) => {
        // A lingering glide's frame loop would fight the smooth scroll.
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
        panMoved: () => movedRef.current,
        panFromCard: () => fromCardRef.current,
    };
};
