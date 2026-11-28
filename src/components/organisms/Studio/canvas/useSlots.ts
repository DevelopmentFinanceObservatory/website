'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';

import {
    type CardView,
    clamp,
    isSparkline,
    LEAVE_MS,
    resolveCardView,
    type Slot,
    type Slots,
    SPARK_W,
    spawnSpan,
    widthRange,
} from './layout';
import {
    arrive,
    type DropTarget,
    emptyRows,
    type FitReport,
    fit,
    moveTo,
    originOf,
    rectsOf,
    remove,
    rename,
    type RowsState,
    rowsFromOrder,
    rowsFromRects,
    saveOf,
    setWidth,
} from './rows';

import type { CardLayout } from '@/lib/chat/history';
import type { Widget } from '@/lib/chat/widgets';

export type SavedBoard = { layout: CardLayout; order: string[][][] };

type UseSlotsArgs = {
    widgets: Widget[];
    // Per-card view picks. A view decides the widths a card may take.
    views: Record<string, CardView>;
    // The turn each harness card came in, so a turn's cards land together.
    turns: Record<string, number>;
    // A restored conversation's saved board, read once when it changes: the
    // cards it names take their saved places, by `initialOrder` when the
    // save has one and by the rects otherwise.
    initialLayout?: CardLayout;
    initialOrder?: string[][][];
    // The width in cells the rows wrap at.
    viewCols: number;
    // Reports the board after every change, for persistence.
    onLayoutChange?: (saved: SavedBoard) => void;
    // Cards that replaced another, new id → old id: each takes the old
    // card's place and width.
    replacedIds?: Record<string, string>;
};

// A card taken off the board, drawn at its last rect while it fades. Its
// place and size are kept for a replacement that arrives after it left.
type Leaving = {
    slot: Slot;
    origin: DropTarget | null;
    size: { w: number; h: number };
    at: number;
};

type Board = {
    rows: RowsState;
    widgets: Record<string, Widget>;
    z: Record<string, number>;
    nextZ: number;
    leaving: Record<string, Leaving>;
    // The saved layout the board was last loaded from.
    opened?: CardLayout;
};

const EMPTY_BOARD: Board = { rows: emptyRows(), widgets: {}, z: {}, nextZ: 1, leaving: {} };

const isSmall = (widget: Widget | undefined) =>
    widget?.kind === 'key_number' || widget?.kind === 'text';

// The width a card keeps in its view: a sparkline stays at SPARK_W, and any
// other width comes inside the view's range.
const widthIn = (widget: Widget, view: CardView | null, w: number) => {
    if (isSparkline(widget, view, w)) {
        return SPARK_W;
    }

    const { min, max } = widthRange(widget, view);

    return clamp(w, min, max);
};

const withRows = (board: Board, rows: RowsState): Board =>
    rows === board.rows ? board : { ...board, rows };

type SyncArgs = Required<Pick<UseSlotsArgs, 'widgets' | 'views' | 'turns' | 'replacedIds'>> &
    Pick<UseSlotsArgs, 'initialLayout' | 'initialOrder'> & { cols: number };

// Feeds the widgets on the canvas to the rows: replacements take their old
// card's place, cards gone leave, a new save loads, and the rest arrive.
const sync = (prev: Board, args: SyncArgs): Board => {
    const { widgets, views, turns, replacedIds, initialLayout, initialOrder, cols } = args;
    const byId: Record<string, Widget> = Object.fromEntries(widgets.map((w) => [w.id, w]));
    const viewOf = (widget: Widget) => resolveCardView(widget, views[widget.id]).view;
    const ctx = {
        cols,
        turnOf: (id: string) => turns[id],
        small: (id: string) => isSmall(byId[id]),
    };
    const z = { ...prev.z };
    let { rows, nextZ } = prev;
    const leaving = { ...prev.leaving };

    for (const [to, from] of Object.entries(replacedIds)) {
        if (!byId[to] || rows.size[to]) {
            continue;
        }

        const faded = leaving[from];

        if (rows.size[from]) {
            rows = rename(rows, from, to);
        } else if (faded) {
            rows = arrive(rows, [{ id: to, ...faded.size, small: isSmall(byId[to]) }], ctx);
            rows = faded.origin ? moveTo(rows, to, faded.origin) : rows;
            delete leaving[from];
        } else {
            continue;
        }

        z[to] = z[from] ?? nextZ++;
    }

    const gone = Object.keys(rows.size).filter((id) => !byId[id]);

    if (gone.length) {
        const { rects } = rectsOf(rows, cols);
        const at = performance.now();

        for (const id of gone) {
            const widget = prev.widgets[id];

            if (widget) {
                leaving[id] = {
                    slot: { ...rects[id], z: 0, widget, leaving: true },
                    origin: originOf(rows, id),
                    size: { w: rows.size[id].w, h: rows.size[id].h },
                    at,
                };
            }

            rows = remove(rows, id);
        }
    }

    for (const id of Object.keys(leaving)) {
        if (byId[id]) {
            delete leaving[id];
        }
    }

    const loading = initialLayout !== prev.opened;

    if (loading) {
        const named = widgets.filter((w) => !rows.size[w.id] && initialLayout?.[w.id]);

        if (initialLayout && named.length) {
            const loaded = initialOrder
                ? rowsFromOrder(
                      named.map((w) => w.id),
                      initialOrder,
                      initialLayout,
                  )
                : rowsFromRects(
                      named.map((w) => ({ id: w.id, small: isSmall(w) })),
                      initialLayout,
                  );

            rows = {
                rows: [...rows.rows, ...loaded.rows],
                size: { ...rows.size, ...loaded.size },
                drawn: rows.drawn,
            };
        }
    }

    // A card the loaded save sized but did not place keeps its saved size.
    const arriving = widgets
        .filter((w) => !rows.size[w.id])
        .map((w) => {
            const saved = loading ? initialLayout?.[w.id] : undefined;

            return {
                id: w.id,
                turn: turns[w.id],
                small: isSmall(w),
                ...(saved
                    ? { w: saved.w, h: saved.h }
                    : spawnSpan(w, resolveCardView(w, views[w.id]))),
            };
        });

    if (arriving.length) {
        rows = arrive(rows, arriving, ctx);
    }

    for (const widget of widgets) {
        const size = rows.size[widget.id];

        if (!size) {
            continue;
        }

        const w = widthIn(widget, viewOf(widget), size.w);

        if (w !== size.w) {
            rows = setWidth(rows, widget.id, w);
        }

        z[widget.id] ??= nextZ++;
    }

    const sameWidgets =
        widgets.length === Object.keys(prev.widgets).length &&
        widgets.every((w) => prev.widgets[w.id] === w);
    const sameLeaving =
        Object.keys(leaving).length === Object.keys(prev.leaving).length &&
        Object.keys(leaving).every((id) => leaving[id] === prev.leaving[id]);

    if (rows === prev.rows && sameWidgets && sameLeaving && !loading) {
        return prev;
    }

    return { rows, widgets: byId, z, nextZ, leaving, opened: initialLayout };
};

/**
 * Where every card sits: a thin adapter over the Rows engine (`rows.ts`).
 * It feeds the engine the widgets as they stream in, a loaded save, each
 * card's fit, removals and replacements, and derives every card's rect at
 * the committed view width. A card taken off the canvas leaves the rows at
 * once and fades at its last rect, under its neighbours.
 */
export const useSlots = ({
    widgets,
    views,
    turns,
    initialLayout,
    initialOrder,
    viewCols,
    onLayoutChange,
    replacedIds,
}: UseSlotsArgs) => {
    const [board, setBoard] = useState<Board>(EMPTY_BOARD);

    // rAF-wrapped by the house convention.
    useEffect(() => {
        if (!viewCols) {
            return undefined;
        }

        let timer = 0;
        const frame = requestAnimationFrame(() => {
            setBoard((prev) =>
                sync(prev, {
                    widgets,
                    views,
                    turns,
                    replacedIds: replacedIds ?? {},
                    initialLayout,
                    initialOrder,
                    cols: viewCols,
                }),
            );

            // Prune whatever finished fading; a no-op when nothing left.
            timer = window.setTimeout(() => {
                const now = performance.now();

                setBoard((prev) => {
                    const kept = Object.entries(prev.leaving).filter(
                        ([, gone]) => now - gone.at < LEAVE_MS,
                    );

                    return kept.length === Object.keys(prev.leaving).length
                        ? prev
                        : { ...prev, leaving: Object.fromEntries(kept) };
                });
            }, LEAVE_MS);
        });

        return () => {
            cancelAnimationFrame(frame);
            window.clearTimeout(timer);
        };
    }, [widgets, views, turns, viewCols, initialLayout, initialOrder, replacedIds]);

    const { rects, height } = useMemo(
        () => (viewCols ? rectsOf(board.rows, viewCols) : { rects: {}, height: 0 }),
        [board.rows, viewCols],
    );

    const slots = useMemo(() => {
        const next: Slots = {};

        for (const [id, gone] of Object.entries(board.leaving)) {
            next[id] = gone.slot;
        }

        for (const [id, rect] of Object.entries(rects)) {
            const widget = board.widgets[id];

            if (widget) {
                next[id] = { ...rect, z: board.z[id] ?? 1, widget };
            }
        }

        return next;
    }, [rects, board.leaving, board.widgets, board.z]);

    useEffect(() => {
        if (onLayoutChange && viewCols) {
            onLayoutChange(saveOf(board.rows, viewCols));
        }
    }, [board.rows, viewCols, onLayoutChange]);

    const update = useCallback(
        (change: (rows: RowsState) => RowsState) =>
            setBoard((prev) => withRows(prev, change(prev.rows))),
        [],
    );

    const fitCard = useCallback(
        (id: string, report: FitReport) => update((rows) => fit(rows, id, report)),
        [update],
    );

    // Lifts a card above everything else (a grab); it stays there.
    const raise = useCallback(
        (id: string) =>
            setBoard((prev) =>
                prev.z[id] === undefined
                    ? prev
                    : { ...prev, z: { ...prev.z, [id]: prev.nextZ }, nextZ: prev.nextZ + 1 },
            ),
        [],
    );

    return { slots, rows: board.rows, height, fitCard, update, raise };
};
