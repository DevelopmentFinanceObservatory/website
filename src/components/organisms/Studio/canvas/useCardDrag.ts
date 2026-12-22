'use client';

import { type RefObject, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

import { dwellScrollSpeed, edgeScrollSpeed, scrollerOf } from './board';
import { cardPressAction, dragLifts } from './cardPress';
import { clamp, type Rect, type Slots } from './layout';
import {
    type Column,
    columnTarget,
    type DropTarget,
    dragTarget,
    moveTo,
    originOf,
    type RowsState,
} from './rows';

/**
 * Drag-to-rearrange (see cardPress.ts for which presses drag). A press lifts
 * the card only after a short move, so it can be a click on what it landed
 * on. Heavy-object drag: mass shows in POSITION. The card trails the pointer
 * through a viscous follow and catches up (FOLLOW per frame), and leans
 * slightly AGAINST its own motion around the grab point.
 * Everything is critically damped, with no spring and no oscillation. Held
 * near the scroller's top or bottom edge for EDGE_DWELL_MS, the sheet
 * auto-scrolls. The scrolled distance counts toward the drag.
 *
 * The target is the rows' place under the grab point as the card is drawn
 * (`dragTarget`, from the card's own place, or `columnTarget` on a board
 * drawn in one column), so the marker the board shows at the previewed place
 * agrees with the card, and the drop is the last previewed target. Escape
 * puts the card back.
 */
const FOLLOW = 0.18;
const TILT_PER_VELOCITY = 0.75;
const TILT_MAX = 12;
const TILT_EASE = 0.15;

export type Drag = {
    id: string;
    dx: number;
    dy: number;
    tilt: number;
    // Where the card lands if it is dropped now. The board previews it.
    target: DropTarget | null;
};

type UseCardDragArgs = {
    boardRef: RefObject<HTMLDivElement | null>;
    CELL: number;
    f: number;
    slots: Slots;
    rows: RowsState;
    cols: number;
    update: (change: (rows: RowsState) => RowsState) => void;
    // A grab lifts the card above everything (the sheet's z counter).
    raise: (id: string) => void;
    // The ids currently on the sheet: a card can't stay grabbed while it's
    // being replaced.
    widgetIds: Set<string>;
    // The board is drawn in one column. A touch scrolls the canvas and never
    // drags a card (cardPress.ts), and a mouse or pen drop is read from the
    // column (columnTarget).
    column?: Column;
};

const sameTarget = (a: DropTarget | null, b: DropTarget | null) =>
    JSON.stringify(a) === JSON.stringify(b);

export const useCardDrag = ({
    boardRef,
    CELL,
    f,
    slots,
    rows,
    cols,
    update,
    raise,
    widgetIds,
    column = false,
}: UseCardDragArgs) => {
    const [drag, setDrag] = useState<Drag | null>(null);
    // Where the card is held, relative to its slot — the rotation/scale pivot.
    // Persists after release so the settle animation keeps the same origin.
    const [grab, setGrab] = useState<{ id: string; x: number; y: number } | null>(null);
    // The card's rect when it was lifted.
    const [held, setHeld] = useState<Rect | null>(null);
    const heldRef = useRef<Rect | null>(null);
    // The press that may become a drag; `lifted` once it has moved far
    // enough to pick the card up. The grab point is measured at the press.
    const startRef = useRef<{
        id: string;
        // The card box the press came down on, which captures the pointer on
        // lift.
        box: HTMLElement;
        pointerId: number;
        pointerType: string;
        x: number;
        y: number;
        grabX: number;
        grabY: number;
        scrollTop: number;
        lifted: boolean;
    } | null>(null);
    // Live mirror of the drag state — pointerup handlers can lag a render
    // behind the frame loop, so the commit reads the ref, not the state.
    const dragRef = useRef<Drag | null>(null);
    const pointRef = useRef({ x: 0, y: 0 });
    // Heavy-body state: the card's smoothed position (it trails the raw
    // pointer delta), its previous x (for velocity) and the current lean.
    const posRef = useRef({ x: 0, y: 0 });
    const prevXRef = useRef(0);
    const tiltRef = useRef(0);
    const rafRef = useRef(0);
    // When the pointer entered an edge zone, null while outside one.
    const edgeSinceRef = useRef<number | null>(null);
    // The drop target the drawn card last resolved to.
    const targetRef = useRef<DropTarget | null>(null);
    // The frame loop and the release read the latest board.
    const boardStateRef = useRef({ rows, cols, CELL, column });
    // Removes the window listeners that follow a press until it lifts.
    const unwatchRef = useRef<(() => void) | null>(null);
    // The window listeners lift through this render's `lift`, which reads
    // this render's slots.
    const liftRef = useRef<(event: PointerEvent) => void>(() => undefined);

    // A layout effect, so the re-aim below reads this render's rows.
    useLayoutEffect(() => {
        boardStateRef.current = { rows, cols, CELL, column };
    });

    const unwatch = useCallback(() => {
        unwatchRef.current?.();
        unwatchRef.current = null;
    }, []);

    const cancel = useCallback(() => {
        unwatch();
        startRef.current = null;
        dragRef.current = null;
        targetRef.current = null;
        edgeSinceRef.current = null;
        cancelAnimationFrame(rafRef.current);
        rafRef.current = 0;
        tiltRef.current = 0;
        setDrag(null);
    }, [unwatch]);

    useEffect(
        () => () => {
            unwatch();
            cancelAnimationFrame(rafRef.current);
        },
        [unwatch],
    );

    // The grabbed card vanished (taken off the canvas) → let go.
    useEffect(() => {
        if (startRef.current && !widgetIds.has(startRef.current.id)) {
            cancel();
        }
    }, [widgetIds, cancel]);

    // Escape drops nothing. The card goes back to its place and the others
    // close up again, since the rows never changed.
    const lifted = !!drag;

    useEffect(() => {
        if (!lifted) {
            return undefined;
        }

        const onKey = (event: KeyboardEvent) => {
            if (event.key === 'Escape') {
                event.preventDefault();
                event.stopPropagation();
                cancel();
            }
        };

        window.addEventListener('keydown', onKey, { capture: true });

        return () => window.removeEventListener('keydown', onKey, { capture: true });
    }, [lifted, cancel]);

    // The target under the grab point of the card as drawn.
    const aim = (start: NonNullable<typeof startRef.current>): DropTarget | null => {
        const now = boardStateRef.current;
        const from = heldRef.current;

        if (!from || !now.cols) {
            return targetRef.current;
        }

        const point = {
            col: from.col + (posRef.current.x + start.grabX) / now.CELL,
            row: from.row + (posRef.current.y + start.grabY) / now.CELL,
        };
        // One column is drawn from the rows without changing them, so its
        // target is read from the column and named in the rows.
        const next = now.column
            ? columnTarget(now.rows, start.id, point, targetRef.current, now.cols, now.column)
            : dragTarget(now.rows, start.id, point, targetRef.current, now.cols);

        if (!sameTarget(next, targetRef.current)) {
            targetRef.current = next;
        }

        return targetRef.current;
    };

    // One frame loop for the whole drag: applies edge auto-scroll, then the
    // heavy-body step. The raw target is the pointer delta plus however far
    // the sheet has scrolled since grab (auto-scroll and wheel both slide the
    // sheet under a stationary pointer); the card approaches it viscously and
    // leans against its own smoothed velocity.
    const frame = (time: number) => {
        const start = startRef.current;

        if (!start) {
            rafRef.current = 0;

            return;
        }

        const scroller = scrollerOf(boardRef);
        const edge = dwellScrollSpeed(
            edgeScrollSpeed(scroller, pointRef.current.y, f),
            edgeSinceRef.current,
            time,
        );

        edgeSinceRef.current = edge.since;

        if (scroller && edge.speed !== 0) {
            scroller.scrollBy(0, edge.speed);
        }

        const scrollDeltaY = (scroller?.scrollTop ?? 0) - start.scrollTop;
        const targetX = pointRef.current.x - start.x;
        const targetY = pointRef.current.y - start.y + scrollDeltaY;

        posRef.current = {
            x: posRef.current.x + (targetX - posRef.current.x) * FOLLOW,
            y: posRef.current.y + (targetY - posRef.current.y) * FOLLOW,
        };

        const vx = posRef.current.x - prevXRef.current;

        prevXRef.current = posRef.current.x;
        const lean = clamp(-vx * TILT_PER_VELOCITY, -TILT_MAX, TILT_MAX);

        tiltRef.current += (lean - tiltRef.current) * TILT_EASE;

        // Fully at rest → snap flush so the numbers stop churning.
        if (
            Math.abs(targetX - posRef.current.x) < 0.5 &&
            Math.abs(targetY - posRef.current.y) < 0.5 &&
            Math.abs(vx) < 0.05 &&
            Math.abs(tiltRef.current) < 0.1
        ) {
            posRef.current = { x: targetX, y: targetY };
            tiltRef.current = 0;
        }

        const next: Drag = {
            id: start.id,
            dx: posRef.current.x,
            dy: posRef.current.y,
            tilt: tiltRef.current,
            target: aim(start),
        };
        const prev = dragRef.current;

        if (
            !prev ||
            prev.target !== next.target ||
            Math.abs(prev.dx - next.dx) > 0.05 ||
            Math.abs(prev.dy - next.dy) > 0.05 ||
            Math.abs(prev.tilt - next.tilt) > 0.02
        ) {
            dragRef.current = next;
            setDrag(next);
        }

        rafRef.current = requestAnimationFrame(frame);
    };

    const startDrag = (id: string) => (event: React.PointerEvent<HTMLElement>) => {
        // The board's pan handler reads the same decision, so a drag press
        // needs no stopPropagation. The press is left uncaptured and
        // unprevented until it lifts, so the content under it gets its click.
        if (event.button !== 0 || cardPressAction(event, !!column) !== 'drag') {
            return;
        }

        const scroller = scrollerOf(boardRef);
        // The pivot is the exact point being held, measured against the card
        // the pointer came down on.
        const slotRect = event.currentTarget.getBoundingClientRect();

        unwatch();
        startRef.current = {
            id,
            box: event.currentTarget,
            pointerId: event.pointerId,
            pointerType: event.pointerType,
            x: event.clientX,
            y: event.clientY,
            grabX: event.clientX - slotRect.left,
            grabY: event.clientY - slotRect.top,
            scrollTop: scroller?.scrollTop ?? 0,
            lifted: false,
        };
        pointRef.current = { x: event.clientX, y: event.clientY };

        // The window follows the press until it lifts. A press near the
        // card's edge that heads outward leaves the box before it has moved
        // far enough, and the box would hear no more of it.
        const onMove = (move: PointerEvent) => {
            const start = startRef.current;

            if (!start || start.lifted || move.pointerId !== start.pointerId) {
                return;
            }

            // A release the window missed, outside the browser.
            if (move.buttons === 0) {
                cancel();

                return;
            }

            pointRef.current = { x: move.clientX, y: move.clientY };

            if (dragLifts(move.clientX - start.x, move.clientY - start.y, start.pointerType)) {
                liftRef.current(move);
            }
        };
        const onEnd = (end: PointerEvent) => {
            if (end.pointerId === startRef.current?.pointerId && !startRef.current.lifted) {
                cancel();
            }
        };

        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onEnd);
        window.addEventListener('pointercancel', onEnd);
        unwatchRef.current = () => {
            window.removeEventListener('pointermove', onMove);
            window.removeEventListener('pointerup', onEnd);
            window.removeEventListener('pointercancel', onEnd);
        };
    };

    // A single mouse press that may drag selects no text. A double click
    // selects a word.
    const holdSelection = (event: React.MouseEvent) => {
        if (startRef.current && !startRef.current.lifted && event.detail < 2) {
            event.preventDefault();
        }
    };

    // Picks the card up once the press has moved far enough. From here the
    // card holds the pointer, so the moves and the release stay with it.
    const lift = (event: PointerEvent) => {
        const start = startRef.current;

        if (!start) {
            return;
        }

        unwatch();
        start.lifted = true;
        start.box.setPointerCapture(event.pointerId);
        window.getSelection()?.removeAllRanges();
        setGrab({ id: start.id, x: start.grabX, y: start.grabY });

        const slot = slots[start.id];
        const from = slot ? { col: slot.col, row: slot.row, w: slot.w, h: slot.h } : null;

        heldRef.current = from;
        setHeld(from);
        targetRef.current = originOf(boardStateRef.current.rows, start.id);
        posRef.current = { x: 0, y: 0 };
        prevXRef.current = 0;
        tiltRef.current = 0;
        edgeSinceRef.current = null;
        // The grabbed card rides above everything it crosses — and stays there.
        raise(start.id);
        dragRef.current = { id: start.id, dx: 0, dy: 0, tilt: 0, target: targetRef.current };
        setDrag(dragRef.current);
        cancelAnimationFrame(rafRef.current);
        rafRef.current = requestAnimationFrame(frame);
    };

    useEffect(() => {
        liftRef.current = lift;
    });

    // The rows the target's indices count in. A drag changes the rows only
    // at its drop, so rows that change while a card is held changed under
    // it (a card or a placeholder arriving, landing or leaving), and a held
    // target may name another place. It is resolved afresh, with no
    // hysteresis, against the new rows, and written to the drag the board
    // previews before the browser paints, so no frame aims at the place the
    // old indices named.
    const rowList = rows.rows;

    useLayoutEffect(() => {
        const start = startRef.current;
        const current = dragRef.current;

        if (!start?.lifted || !current) {
            return;
        }

        targetRef.current = null;

        const target = aim(start);

        if (!sameTarget(target, current.target)) {
            dragRef.current = { ...current, target };
            setDrag(dragRef.current);
        }
    }, [rowList]);

    const moveDrag = (event: React.PointerEvent<HTMLElement>) => {
        const start = startRef.current;

        // Before the lift the window listeners in startDrag follow the press.
        if (!start?.lifted || event.pointerId !== start.pointerId) {
            return;
        }

        // The frame loop reads pointer positions per frame and derives the
        // acceleration itself — the handler only records where the pointer is.
        pointRef.current = { x: event.clientX, y: event.clientY };
    };

    const endDrag = (commit: boolean) => () => {
        const current = dragRef.current;
        const target = targetRef.current;

        cancel();

        // One commit drops the lift and moves the card to the previewed
        // place, so its translate transition runs from where it was let go.
        if (commit && current && target) {
            update((prev) => moveTo(prev, current.id, target));
        }
    };

    return {
        drag,
        grab,
        // The card's rect when it was lifted. Its translate is this rect
        // plus the drag offset.
        held: drag ? held : null,
        // Read by frame-lag-safe checks (the arrival scroll skips a busy user).
        isDragging: () => !!startRef.current?.lifted,
        startDrag,
        holdSelection,
        moveDrag,
        endDrag,
    };
};
