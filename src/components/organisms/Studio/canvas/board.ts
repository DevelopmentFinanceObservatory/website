import type { RefObject } from 'react';

/**
 * Small shared bits of the whiteboard's interaction layer: the scroller
 * lookup and the edge auto-scroll speed that drag and resize both use.
 */

// Auto-scroll hot zone at the scroller's edges (px) and its max speed
// (px per frame) — both scaled by the fluid factor at call time.
const SCROLL_ZONE = 60;
const SCROLL_SPEED = 14;

// The board's scroll container (the sheet lives inside .canvasContent).
export const scrollerOf = (boardRef: RefObject<HTMLDivElement | null>): HTMLElement | null =>
    boardRef.current?.parentElement ?? null;

// Edge auto-scroll speed for a pointer height. The deeper into the zone at
// the top or bottom edge, the faster the sheet slides that way. The sheet
// scrolls down only, so there is no sideways speed. (The canvas overhangs
// the window bottom, so the visible edge is what counts.)
export const edgeScrollSpeed = (
    scroller: HTMLElement | null,
    clientY: number,
    f: number,
): number => {
    if (!scroller) {
        return 0;
    }

    const rect = scroller.getBoundingClientRect();
    const bottomEdge = Math.min(rect.bottom, window.innerHeight);
    const zone = SCROLL_ZONE * f;
    const speed = SCROLL_SPEED * f;

    if (clientY > bottomEdge - zone) {
        return Math.min(1, (clientY - (bottomEdge - zone)) / zone) * speed;
    }

    if (clientY < rect.top + zone) {
        return -Math.min(1, (rect.top + zone - clientY) / zone) * speed;
    }

    return 0;
};

// How long a dragged card waits inside an edge zone before the sheet
// scrolls (ms), so carrying a card past the edge on its way elsewhere does
// not scroll the board.
export const EDGE_DWELL_MS = 200;

// The edge speed once the pointer has stayed inside the zone for
// EDGE_DWELL_MS. `since` is when it entered (null while outside), and the
// caller keeps it between frames.
export const dwellScrollSpeed = (
    speed: number,
    since: number | null,
    now: number,
): { speed: number; since: number | null } => {
    if (speed === 0) {
        return { speed: 0, since: null };
    }

    const entered = since ?? now;

    return { speed: now - entered >= EDGE_DWELL_MS ? speed : 0, since: entered };
};

// The live view rectangle: scroll position, size and how far the scroller
// runs past the window bottom (the canvas deliberately overhangs).
export type BoardView = {
    left: number;
    top: number;
    width: number;
    height: number;
    overhang: number;
};
