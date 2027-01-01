'use client';

import { type RefObject, useEffect, useState } from 'react';

import { type BoardView, scrollerOf } from './board';

// How long a width in cells stays the same before the lines are packed for it. The side panel
// pauses for about 100 ms before it opens and slows to under a cell in 100 ms as it stops, and
// neither is a width to pack for.
const COLS_SETTLE_MS = 250;

const sameView = (a: BoardView, b: BoardView): boolean =>
    a.left === b.left &&
    a.top === b.top &&
    a.width === b.width &&
    a.height === b.height &&
    a.overhang === b.overhang;

/**
 * A sheet with no page pattern beneath it to line up with (the Prompt layout), so the origin stays
 * at 0, 0. The cards stand `inset` cells in from the left, the top and the right, and the rows wrap
 * to the width left once `reserveRight` px are taken off the view.
 */
export type SheetFrame = { inset: number; reserveRight: number };

/**
 * The board's frame of reference. `origin` lands this sheet's grid on the same screen lines as the
 * static pattern it covers, so the mount swap is invisible. `moving` is whether the view's width is
 * on its way to other columns than the committed ones.
 */
export const useBoardView = (
    boardRef: RefObject<HTMLDivElement | null>,
    CELL: number,
    frame?: SheetFrame,
) => {
    const [view, setView] = useState<BoardView>({
        left: 0,
        top: 0,
        width: 0,
        height: 0,
        overhang: 0,
    });
    const [origin, setOrigin] = useState({ x: 0, y: 0 });

    useEffect(() => {
        const scroller = scrollerOf(boardRef);

        if (!scroller) {
            return undefined;
        }

        let raf = 0;
        const update = () => {
            raf = 0;
            const next: BoardView = {
                left: scroller.scrollLeft,
                top: scroller.scrollTop,
                width: scroller.clientWidth,
                height: scroller.clientHeight,
                overhang: Math.max(
                    0,
                    Math.round(scroller.getBoundingClientRect().bottom - window.innerHeight),
                ),
            };

            setView((prev) => (sameView(prev, next) ? prev : next));
        };
        const schedule = () => {
            if (!raf) {
                raf = requestAnimationFrame(update);
            }
        };

        schedule();
        scroller.addEventListener('scroll', schedule, { passive: true });
        const observer = new ResizeObserver(schedule);

        observer.observe(scroller);

        return () => {
            scroller.removeEventListener('scroll', schedule);
            observer.disconnect();
            cancelAnimationFrame(raf);
        };
    }, [boardRef]);

    const alignToPage = !frame;

    useEffect(() => {
        if (!alignToPage) {
            return undefined;
        }

        const raf = requestAnimationFrame(() => {
            const el = boardRef.current;

            if (el) {
                const rect = el.getBoundingClientRect();
                const scroller = el.parentElement;
                const left = rect.left + (scroller?.scrollLeft ?? 0);
                const top = rect.top + (scroller?.scrollTop ?? 0);

                setOrigin({
                    x: (CELL - (left % CELL)) % CELL,
                    y: (CELL - (top % CELL)) % CELL,
                });
            }
        });

        return () => cancelAnimationFrame(raf);
    }, [CELL, boardRef, alignToPage]);

    // A new width is committed once it has stayed for COLS_SETTLE_MS, so a sliding panel rewraps
    // the board once. A frame's reserve is taken off before the wait, so a reserve that falls to 0
    // as the panel starts to open waits with the width the panel is narrowing.
    const liveCols = !view.width
        ? 0
        : frame
          ? Math.max(10, Math.floor((view.width - frame.reserveRight) / CELL) - 2 * frame.inset)
          : Math.max(10, Math.floor(view.width / CELL) - 1);
    const [viewCols, setViewCols] = useState(0);

    useEffect(() => {
        if (liveCols === viewCols) {
            return undefined;
        }

        const timer = window.setTimeout(() => setViewCols(liveCols), viewCols ? COLS_SETTLE_MS : 0);

        return () => window.clearTimeout(timer);
    }, [liveCols, viewCols]);

    return { view, origin, viewCols, moving: liveCols !== viewCols };
};
