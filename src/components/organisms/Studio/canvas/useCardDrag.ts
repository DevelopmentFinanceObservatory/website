'use client';

import { type RefObject, useCallback, useEffect, useRef, useState } from 'react';

import { edgeScrollSpeed, scrollerOf } from './board';
import { cardPressAction, dragLifts } from './cardPress';
import { clamp, type Rect, type Slots } from './layout';
import { type DropTarget, dragTarget, moveTo, originOf, type RowsState } from './rows';

/**
 * Drag-to-rearrange by the card's head row and frame (see cardPress.ts for
 * which presses drag). A press there lifts the card only after a short move,
 * so it can still be a click. Heavy-object drag: mass lives in POSITION, not
 * angle — the card trails the pointer through a viscous follow and catches
 * up (FOLLOW per frame), and leans slightly AGAINST its own motion around
 * the grab point. Everything is critically damped — no spring, no
 * oscillation, nothing jelly. Near the scroller's edges the sheet
 * auto-scrolls; the scrolled distance counts toward the drag.
 *
 * The drop puts the card at the rows' target under the pointer
 * (`dragTarget`), followed from the card's own place while it moves, so a
 * zone edge does not flicker.
 */
const FOLLOW = 0.18;
const TILT_PER_VELOCITY = 0.75;
const TILT_MAX = 12;
const TILT_EASE = 0.15;

export type Drag = { id: string; dx: number; dy: number; tilt: number };

type UseCardDragArgs = {
    boardRef: RefObject<HTMLDivElement | null>;
    CELL: number;
    f: number;
    origin: { x: number; y: number };
    slots: Slots;
    rows: RowsState;
    cols: number;
    update: (change: (rows: RowsState) => RowsState) => void;
    // A grab lifts the card above everything (the sheet's z counter).
    raise: (id: string) => void;
    // The ids currently on the sheet: a card can't stay grabbed while it's
    // being replaced.
    widgetIds: Set<string>;
};

export const useCardDrag = ({
    boardRef,
    CELL,
    f,
    origin,
    slots,
    rows,
    cols,
    update,
    raise,
    widgetIds,
}: UseCardDragArgs) => {
    const [drag, setDrag] = useState<Drag | null>(null);
    // Where the card is held, relative to its slot — the rotation/scale pivot.
    // Persists after release so the settle animation keeps the same origin.
    const [grab, setGrab] = useState<{ id: string; x: number; y: number } | null>(null);
    // The card's rect when it was lifted.
    const [held, setHeld] = useState<Rect | null>(null);
    // The press that may become a drag; `lifted` once it has moved far
    // enough to pick the card up. The grab point is measured at the press.
    const startRef = useRef<{
        id: string;
        x: number;
        y: number;
        grabX: number;
        grabY: number;
        scrollTop: number;
        scrollLeft: number;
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
    const scrollSpeedRef = useRef({ x: 0, y: 0 });
    // The drop target the pointer last resolved to.
    const targetRef = useRef<DropTarget | null>(null);
    // The frame loop and the release read the board as it is now.
    const boardStateRef = useRef({ rows, cols, origin, CELL });

    useEffect(() => {
        boardStateRef.current = { rows, cols, origin, CELL };
    });

    const cancel = useCallback(() => {
        startRef.current = null;
        dragRef.current = null;
        scrollSpeedRef.current = { x: 0, y: 0 };
        cancelAnimationFrame(rafRef.current);
        rafRef.current = 0;
        tiltRef.current = 0;
        setDrag(null);
    }, []);

    useEffect(() => () => cancelAnimationFrame(rafRef.current), []);

    // The grabbed card vanished (taken off the canvas) → let go.
    useEffect(() => {
        if (startRef.current && !widgetIds.has(startRef.current.id)) {
            cancel();
        }
    }, [widgetIds, cancel]);

    // One frame loop for the whole drag: applies edge auto-scroll, then the
    // heavy-body step. The raw target is the pointer delta plus however far
    // the sheet has scrolled since grab (auto-scroll and wheel both slide the
    // sheet under a stationary pointer); the card approaches it viscously and
    // leans against its own smoothed velocity.
    const frame = () => {
        const start = startRef.current;

        if (!start) {
            rafRef.current = 0;

            return;
        }

        const scroller = scrollerOf(boardRef);

        if (scroller && (scrollSpeedRef.current.x !== 0 || scrollSpeedRef.current.y !== 0)) {
            scroller.scrollBy(scrollSpeedRef.current.x, scrollSpeedRef.current.y);
        }

        const scrollDeltaX = (scroller?.scrollLeft ?? 0) - start.scrollLeft;
        const scrollDeltaY = (scroller?.scrollTop ?? 0) - start.scrollTop;
        const targetX = pointRef.current.x - start.x + scrollDeltaX;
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

        const next = {
            id: start.id,
            dx: posRef.current.x,
            dy: posRef.current.y,
            tilt: tiltRef.current,
        };
        const prev = dragRef.current;

        if (
            !prev ||
            Math.abs(prev.dx - next.dx) > 0.05 ||
            Math.abs(prev.dy - next.dy) > 0.05 ||
            Math.abs(prev.tilt - next.tilt) > 0.02
        ) {
            dragRef.current = next;
            setDrag(next);
        }

        aim();
        rafRef.current = requestAnimationFrame(frame);
    };

    const startDrag = (id: string) => (event: React.PointerEvent<HTMLElement>) => {
        // Only the head row and the frame drag; the board's pan handler reads
        // the same decision, so a drag press needs no stopPropagation.
        if (cardPressAction(event) !== 'drag') {
            return;
        }

        // No text selection from a drag zone, and the moves stay with the
        // card even if the pointer leaves it before the lift.
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);

        const scroller = scrollerOf(boardRef);
        // The pivot is the exact point being held, measured against the card
        // the pointer came down on.
        const slotRect = event.currentTarget.getBoundingClientRect();

        startRef.current = {
            id,
            x: event.clientX,
            y: event.clientY,
            grabX: event.clientX - slotRect.left,
            grabY: event.clientY - slotRect.top,
            scrollTop: scroller?.scrollTop ?? 0,
            scrollLeft: scroller?.scrollLeft ?? 0,
            lifted: false,
        };
        pointRef.current = { x: event.clientX, y: event.clientY };
    };

    // The target under the pointer, in the rows as they are now.
    const aim = (): DropTarget | null => {
        const start = startRef.current;
        const el = boardRef.current;
        const now = boardStateRef.current;

        if (!start || !el || !now.cols) {
            return targetRef.current;
        }

        const rect = el.getBoundingClientRect();
        const point = {
            col: (pointRef.current.x - rect.left - now.origin.x) / now.CELL,
            row: (pointRef.current.y - rect.top - now.origin.y) / now.CELL,
        };

        targetRef.current = dragTarget(now.rows, start.id, point, targetRef.current, now.cols);

        return targetRef.current;
    };

    // The press has moved far enough: pick the card up.
    const lift = () => {
        const start = startRef.current;

        if (!start) {
            return;
        }

        start.lifted = true;
        setGrab({ id: start.id, x: start.grabX, y: start.grabY });

        const slot = slots[start.id];

        setHeld(slot ? { col: slot.col, row: slot.row, w: slot.w, h: slot.h } : null);
        targetRef.current = originOf(boardStateRef.current.rows, start.id);
        posRef.current = { x: 0, y: 0 };
        prevXRef.current = 0;
        tiltRef.current = 0;
        scrollSpeedRef.current = { x: 0, y: 0 };
        // The grabbed card rides above everything it crosses — and stays there.
        raise(start.id);
        dragRef.current = { id: start.id, dx: 0, dy: 0, tilt: 0 };
        setDrag(dragRef.current);
        cancelAnimationFrame(rafRef.current);
        rafRef.current = requestAnimationFrame(frame);
    };

    const moveDrag = (event: React.PointerEvent) => {
        const start = startRef.current;

        if (!start) {
            return;
        }

        // The frame loop reads pointer positions per frame and derives the
        // acceleration itself — the handler only records where the pointer is.
        pointRef.current = { x: event.clientX, y: event.clientY };

        if (!start.lifted) {
            if (!dragLifts(event.clientX - start.x, event.clientY - start.y)) {
                return;
            }

            lift();
        }

        scrollSpeedRef.current = edgeScrollSpeed(
            scrollerOf(boardRef),
            event.clientX,
            event.clientY,
            f,
        );
    };

    const endDrag = (commit: boolean) => () => {
        const current = dragRef.current;
        const target = commit && current ? aim() : null;

        cancel();

        // One commit drops the lift and moves the card, so its translate
        // transition runs from where it was held.
        if (current && target) {
            update((rows) => moveTo(rows, current.id, target));
        }
    };

    return {
        drag,
        grab,
        // The card's rect when it was lifted: its translate is this rect
        // plus the drag offset.
        held: drag ? held : null,
        // Read by frame-lag-safe checks (the arrival scroll skips a busy user).
        isDragging: () => !!startRef.current?.lifted,
        startDrag,
        moveDrag,
        endDrag,
    };
};
