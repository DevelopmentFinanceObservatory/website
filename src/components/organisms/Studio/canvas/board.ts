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

// ---- scrolling the view to rest

// The studio's easing curve (`--ws-ease`) as control points.
const EASE: readonly [number, number, number, number] = [0.22, 1, 0.36, 1];

// The cubic-bezier's y at progress `x`, by bisection on its x curve.
const ease = (x: number): number => {
    const [x1, y1, x2, y2] = EASE;
    const at = (t: number, a: number, b: number) =>
        3 * (1 - t) ** 2 * t * a + 3 * (1 - t) * t ** 2 * b + t ** 3;
    let low = 0;
    let high = 1;

    for (let step = 0; step < 24; step += 1) {
        const mid = (low + high) / 2;

        if (at(mid, x1, x2) < x) {
            low = mid;
        } else {
            high = mid;
        }
    }

    return at((low + high) / 2, y1, y2);
};

// The studio's one clock for a move (`--ws-dur`), in ms.
const glideMs = (scroller: HTMLElement): number => {
    const value = getComputedStyle(scroller).getPropertyValue('--ws-dur').trim();

    return value.endsWith('ms') ? parseFloat(value) : parseFloat(value) * 1000 || 900;
};

// Frames the sheet's height must hold, and the longest wait (ms), before a
// reduced-motion move goes.
const SETTLE_FRAMES = 3;
const SETTLE_MAX_MS = 400;

// Each scroller's running glide: how to stop it and the scroll it heads for.
const gliding = new WeakMap<HTMLElement, { stop: () => void; top: number }>();

/** A move of the view: the scroll it has put the view at so far, and whether
 *  the view still stands there, which is false once anything else scrolled
 *  it. */
export type Glide = { top: () => number; holds: () => boolean };

/** Where the view comes to rest: the target of a running glide, held inside
 *  the scroll range, and otherwise the scroll it has. */
export const restingTop = (scroller: HTMLElement): number => {
    const glide = gliding.get(scroller);

    return glide
        ? Math.max(0, Math.min(glide.top, scroller.scrollHeight - scroller.clientHeight))
        : scroller.scrollTop;
};

/**
 * Scrolls the view to `left` and `top` the way the studio moves things: one
 * eased glide over `--ws-dur`, in one direction, or at once under reduced
 * motion (once the sheet has settled) or with behavior `instant`. A new glide takes over from a
 * running one, and a wheel, touch, key or press from the reader ends it.
 * The target is held inside the scroll range as the range changes.
 */
export const scrollView = (scroller: HTMLElement, options: ScrollToOptions): Glide => {
    gliding.get(scroller)?.stop();
    gliding.delete(scroller);

    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    // Read back after each scroll, since the browser holds it in range.
    let put = scroller.scrollTop;
    const glide: Glide = {
        top: () => put,
        holds: () => Math.abs(scroller.scrollTop - put) < 1,
    };

    if (options.behavior === 'instant') {
        scroller.scrollTo({ ...options, behavior: 'auto' });
        put = scroller.scrollTop;

        return glide;
    }

    const fromLeft = scroller.scrollLeft;
    const fromTop = scroller.scrollTop;
    const toLeft = options.left ?? fromLeft;
    const toTop = options.top ?? fromTop;
    const duration = glideMs(scroller);
    const start = performance.now();
    let frame = 0;
    const events = ['wheel', 'touchstart', 'pointerdown', 'keydown'] as const;
    const stop = () => {
        cancelAnimationFrame(frame);
        events.forEach((name) => scroller.removeEventListener(name, stop));

        if (gliding.get(scroller)?.stop === stop) {
            gliding.delete(scroller);
        }
    };
    // Reduced motion: no glide, but the move waits until the sheet's height
    // has held still for SETTLE_FRAMES frames (a card takes its derived
    // height a frame after it lands), so it goes once, straight to its rest.
    let height = scroller.scrollHeight;
    let still = 0;
    const step = (now: number) => {
        if (reduced) {
            still = scroller.scrollHeight === height ? still + 1 : 0;
            height = scroller.scrollHeight;

            if (still < SETTLE_FRAMES && now - start < SETTLE_MAX_MS) {
                frame = requestAnimationFrame(step);

                return;
            }
        }

        const progress = reduced ? 1 : Math.min(1, (now - start) / duration);
        const eased = ease(progress);
        const maxLeft = scroller.scrollWidth - scroller.clientWidth;
        const maxTop = scroller.scrollHeight - scroller.clientHeight;

        scroller.scrollTo({
            left: fromLeft + (Math.min(toLeft, maxLeft) - fromLeft) * eased,
            top: fromTop + (Math.min(toTop, maxTop) - fromTop) * eased,
            behavior: 'auto',
        });
        put = scroller.scrollTop;

        if (progress < 1) {
            frame = requestAnimationFrame(step);
        } else {
            stop();
        }
    };

    events.forEach((name) => scroller.addEventListener(name, stop, { passive: true }));
    gliding.set(scroller, { stop, top: toTop });
    frame = requestAnimationFrame(step);

    return glide;
};
