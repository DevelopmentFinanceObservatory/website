'use client';

import { type RefObject, useEffect, useRef, useState } from 'react';

import { edgeScrollSpeed, scrollerOf } from './board';
import { type CardView, clamp, snapWidth } from './layout';
import { type RowsState, setHeight, setWidth, shownHeight } from './rows';

import type { Widget } from '@/lib/chat/widgets';

/**
 * Corner-grip resizing, snapped to cells. The width follows the pointer
 * within the card's readable widths in its view (layout's snapWidth, which
 * also reaches a sparkline's width). The height, once the pointer has moved
 * a whole cell vertically, is asked of the card within the heights it
 * reported (`flex`): a shape card turns it into its ratio or pitch, a stat
 * card holds it as a pad. A table or a note resizes in width alone. Like a
 * drag, holding the grip near an edge auto-scrolls the sheet, and the
 * scrolled distance counts toward the resize (its own rAF loop).
 */
type UseCardResizeArgs = {
    boardRef: RefObject<HTMLDivElement | null>;
    CELL: number;
    f: number;
    rows: RowsState;
    cols: number;
    update: (change: (rows: RowsState) => RowsState) => void;
    // The sheet's height in cells, frozen as its floor while a grip is held.
    height: number;
};

export type ResizeCard = { widget: Widget; view: CardView | null; widthOnly: boolean };

export const useCardResize = ({
    boardRef,
    CELL,
    f,
    rows,
    cols,
    update,
    height,
}: UseCardResizeArgs) => {
    const startRef = useRef<{
        id: string;
        card: ResizeCard;
        // Whether the pointer has moved a whole cell in the vertical. Until
        // it has, the height is the card's own.
        moved: boolean;
        w: number;
        h: number;
        x: number;
        y: number;
        scrollTop: number;
    } | null>(null);
    const rafRef = useRef(0);
    const pointRef = useRef({ x: 0, y: 0 });
    const speedRef = useRef({ x: 0, y: 0 });
    // While a grip is held the sheet must not shrink under it: its height at
    // grab is the floor until release, or shrinking a card at the bottom
    // yanks the scroll and the grip escapes.
    const [floor, setFloor] = useState<number | null>(null);

    useEffect(() => () => cancelAnimationFrame(rafRef.current), []);

    const apply = (clientX: number, clientY: number) => {
        const start = startRef.current;

        if (!start) {
            return;
        }

        const scroller = scrollerOf(boardRef);
        const dx = clientX - start.x;
        const dy = clientY - start.y + (scroller?.scrollTop ?? 0) - start.scrollTop;
        const steps = Math.round(dy / CELL);

        start.moved ||= steps !== 0;

        update((prev) => {
            const { id, card } = start;
            const size = prev.size[id];

            if (!size) {
                return prev;
            }

            const w = snapWidth(card.widget, card.view, start.w + Math.round(dx / CELL), size.w);
            let next = w === size.w ? prev : setWidth(prev, id, w);
            const sized = next.size[id];

            // The same height is not asked again: the card answers a changed
            // ask only.
            if (!card.widthOnly && start.moved && sized.flex) {
                const h = clamp(start.h + steps, sized.flex.min, sized.flex.max);

                if (h !== shownHeight(sized)) {
                    next = setHeight(next, id, h);
                }
            }

            return next;
        });
    };

    // The resize frame loop: scroll by the edge speed and re-apply the size
    // from the last pointer position (the sheet moved under it).
    const frame = () => {
        if (!startRef.current) {
            rafRef.current = 0;

            return;
        }

        const speed = speedRef.current;

        if (speed.y !== 0) {
            scrollerOf(boardRef)?.scrollBy(0, speed.y);
            apply(pointRef.current.x, pointRef.current.y);
        }

        rafRef.current = requestAnimationFrame(frame);
    };

    const startResize =
        (id: string, card: ResizeCard) => (event: React.PointerEvent<HTMLElement>) => {
            event.preventDefault();
            event.stopPropagation();
            event.currentTarget.setPointerCapture(event.pointerId);

            const size = rows.size[id];

            if (!size) {
                return;
            }

            // A card drawn narrower than its own width resizes from the width
            // it is drawn at.
            const w = Math.min(size.w, cols);

            if (w !== size.w) {
                update((prev) => setWidth(prev, id, w));
            }

            startRef.current = {
                id,
                card,
                moved: false,
                w,
                h: size.w > cols ? (rows.drawn[id] ?? shownHeight(size)) : shownHeight(size),
                x: event.clientX,
                y: event.clientY,
                scrollTop: scrollerOf(boardRef)?.scrollTop ?? 0,
            };
            pointRef.current = { x: event.clientX, y: event.clientY };
            speedRef.current = { x: 0, y: 0 };
            setFloor(height);

            if (!rafRef.current) {
                rafRef.current = requestAnimationFrame(frame);
            }
        };

    const moveResize = (event: React.PointerEvent) => {
        if (!startRef.current) {
            return;
        }

        pointRef.current = { x: event.clientX, y: event.clientY };
        speedRef.current = edgeScrollSpeed(scrollerOf(boardRef), event.clientX, event.clientY, f);
        apply(event.clientX, event.clientY);
    };

    const endResize = () => {
        startRef.current = null;
        speedRef.current = { x: 0, y: 0 };
        cancelAnimationFrame(rafRef.current);
        rafRef.current = 0;
        // The sheet may shrink to fit now — after the release, not mid-drag.
        setFloor(null);
    };

    return { floor, startResize, moveResize, endResize };
};
