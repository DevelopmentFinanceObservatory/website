'use client';

import { type RefObject, useEffect, useRef, useState } from 'react';

import { edgeScrollSpeed, scrollerOf } from './board';
import {
    type CardView,
    chartSourceOf,
    clamp,
    isSparkline,
    SPARK_W,
    snapWidth,
    widthRange,
} from './layout';
import { type Column, type RowsState, setHeight, setWidth, shapedAt, shownHeight } from './rows';

import type { Widget } from '@/lib/chat/widgets';
import { estimatedRows } from '@/lib/studio/chartFit';

/**
 * Corner-grip resizing, snapped to cells. The width follows the pointer
 * within the card's readable widths in its view, up to the view's width
 * (layout's snapWidth, which also reaches a sparkline's width. A one-series
 * line holds at its readable minimum until the pointer is SNAP_HYSTERESIS
 * past it, then snaps). The height, once the pointer has moved a whole cell
 * vertically, is asked of the card within the heights it reported (`flex`).
 * A shape card turns it into its ratio or pitch, and a stat card holds it as
 * a pad. A table of more than three rows turns it into the rows it shows.
 * A shorter table, a note and a sparkline resize in width alone. Like a drag,
 * holding the grip near the top or bottom edge auto-scrolls the sheet, and
 * the scrolled distance counts toward the resize (its own rAF loop). A key
 * number, a note or a short table that fills a phone's one column has no grip.
 * A chart or longer table there resizes from the column's width.
 */
type UseCardResizeArgs = {
    boardRef: RefObject<HTMLDivElement | null>;
    CELL: number;
    f: number;
    rows: RowsState;
    cols: number;
    update: (change: (rows: RowsState) => RowsState) => void;
    // Packs the cards the resize pushed off their line, once it has ended.
    settle: () => void;
    // The sheet's height in cells, frozen as its floor while a grip is held.
    height: number;
    // The column as drawn (Column), which names the cards that fill it.
    column?: Column;
};

// `noted` marks a card that holds a saved note, whose grip stops at the
// readable width.
export type ResizeCard = {
    widget: Widget;
    view: CardView | null;
    widthOnly: boolean;
    noted: boolean;
};

type Form = 'spark' | 'readable';

// A sparkline's padding, one-line head and three-cell plot come to about
// this many cells, and the card's own report corrects it.
const SPARK_ROWS_GUESS = 7;

// The height a card takes in the commit that switches its form, so its
// width, height and form change together. It is the height the card last
// showed in that form during this gesture, else an estimate. Its next report
// replaces it.
const formHeight = (
    card: ResizeCard,
    form: Form,
    w: number,
    seen: Partial<Record<Form, number>>,
) => {
    const known = seen[form];

    if (known !== undefined) {
        return known;
    }

    const chart = chartSourceOf(card.widget);

    return form === 'spark' || !chart ? SPARK_ROWS_GUESS : estimatedRows(chart, true, w);
};

const withHeight = (state: RowsState, id: string, h: number): RowsState => ({
    ...state,
    size: { ...state.size, [id]: { ...state.size[id], h } },
});

export const useCardResize = ({
    boardRef,
    CELL,
    f,
    rows,
    cols,
    update,
    settle,
    height,
    column = false,
}: UseCardResizeArgs) => {
    const fills = (id: string) => typeof column === 'function' && column(id);
    const canResize = (id: string) => !fills(id) || shapedAt(rows, id, cols);
    const startRef = useRef<{
        id: string;
        card: ResizeCard;
        // Whether the pointer has moved a whole cell in the vertical. Until
        // it has, the height is the card's own.
        moved: boolean;
        // The height the card showed in each form during this gesture.
        seen: Partial<Record<Form, number>>;
        w: number;
        h: number;
        x: number;
        y: number;
        scrollTop: number;
    } | null>(null);
    const rafRef = useRef(0);
    const pointRef = useRef({ x: 0, y: 0 });
    const speedRef = useRef(0);
    // While a grip is held the sheet must not shrink under it. Its height at
    // grab is the floor until release, since shrinking a card at the bottom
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

            const { widget, view, noted } = card;
            // On a view narrower than the card's minimum width the card is
            // drawn at the view's width, which the press adopted, and keeps
            // it. A wider width would be drawn clamped, and a card answers a
            // height ask only at the width it is drawn at.
            const w =
                cols < widthRange(widget, view).min
                    ? start.w
                    : Math.min(
                          snapWidth(widget, view, start.w + Math.round(dx / CELL), size.w, noted),
                          cols,
                      );
            const from: Form = isSparkline(widget, view, size.w, noted) ? 'spark' : 'readable';
            const form: Form = isSparkline(widget, view, w, noted) ? 'spark' : 'readable';
            let next = w === size.w ? prev : setWidth(prev, id, w);

            if (form !== from) {
                start.seen[from] = shownHeight(size);

                return withHeight(next, id, formHeight(card, form, w, start.seen));
            }

            const sized = next.size[id];
            // A spark-capable card whose last report is a sparkline's has not
            // measured its readable form yet, and its band is the sparkline's.
            const measured = !isSparkline(widget, view, SPARK_W, noted) || sized.shaped === true;

            // The same height is not asked again, since the card answers a
            // changed ask only.
            if (!card.widthOnly && form === 'readable' && measured && start.moved && sized.flex) {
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

        if (speed !== 0) {
            scrollerOf(boardRef)?.scrollBy(0, speed);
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

            // A card drawn at another width than its own resizes from the width
            // and height it is drawn at.
            const w = fills(id) ? cols : Math.min(size.w, cols);

            if (w !== size.w) {
                update((prev) => setWidth(prev, id, w));
            }

            startRef.current = {
                id,
                card,
                moved: false,
                seen: {},
                w,
                h: w === size.w ? shownHeight(size) : (rows.drawn[id]?.rows ?? shownHeight(size)),
                x: event.clientX,
                y: event.clientY,
                scrollTop: scrollerOf(boardRef)?.scrollTop ?? 0,
            };
            pointRef.current = { x: event.clientX, y: event.clientY };
            speedRef.current = 0;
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
        speedRef.current = edgeScrollSpeed(scrollerOf(boardRef), event.clientY, f);
        apply(event.clientX, event.clientY);
    };

    const endResize = () => {
        startRef.current = null;
        speedRef.current = 0;
        cancelAnimationFrame(rafRef.current);
        rafRef.current = 0;
        // The sheet may shrink to fit now — after the release, not mid-drag.
        setFloor(null);
        settle();
    };

    // A grip that leaves the page under the pointer, as its card does or as a
    // turned phone draws its card across the column, sends no release.
    useEffect(() => {
        const id = startRef.current?.id;

        if (id !== undefined && (!rows.size[id] || !canResize(id))) {
            endResize();
        }
    });

    return { floor, canResize, startResize, moveResize, endResize };
};
