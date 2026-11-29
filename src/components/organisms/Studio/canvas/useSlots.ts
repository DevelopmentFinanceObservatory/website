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
    tidyFloor,
    widthRange,
} from './layout';
import {
    ARRIVAL_COLS,
    arrive,
    type DropTarget,
    emptyRows,
    type FitReport,
    fit,
    gather,
    type LoadedPads,
    moveTo,
    originOf,
    rectsOf,
    remove,
    rename,
    restoreChoices,
    type RowsState,
    rowsFromOrder,
    rowsFromRects,
    saveOf,
    setWidth,
} from './rows';
import { levelRows, readyRows, resizedCards, type TidyContext, tidyWidths } from './rowsTidy';
import type { CardShapes } from '../hooks/useCanvasDocument';

import type { CardLayout } from '@/lib/chat/history';
import type { Widget } from '@/lib/chat/widgets';

export type SavedBoard = { layout: CardLayout; order: string[][][]; pads?: Record<string, number> };

// What a board action did: 'unchanged' when the board was left as it was.
export type BoardChange = 'changed' | 'unchanged';

// How long Tidy's second step waits for the resized cards to measure
// themselves before it levels the rows that are ready.
const TIDY_WAIT_MS = 1000;

type UseSlotsArgs = {
    widgets: Widget[];
    // Per-card view picks. A view decides the widths a card may take.
    views: Record<string, CardView>;
    // The saved notes by widget id. A noted card is never a sparkline, so a
    // note added to one widens it to its readable minimum.
    notes: Record<string, string>;
    // The turn each harness card came in, so a turn's cards land together.
    turns: Record<string, number>;
    // A restored conversation's saved board, read once when it changes. The
    // cards it names take their saved places, by `initialOrder` when the
    // save has one and by the rects otherwise.
    initialLayout?: CardLayout;
    initialOrder?: string[][][];
    // The saved cells each content card is held over its need. A save
    // without them predates pads (LoadedPads).
    initialPads?: Record<string, number>;
    // The width in cells the rows wrap at.
    viewCols: number;
    // Reports the board after every change, for persistence.
    onLayoutChange?: (saved: SavedBoard) => void;
    // Cards that replaced another, new id → old id. Each takes the old
    // card's place and width.
    replacedIds?: Record<string, string>;
    // The stored card shapes, kept with the board before a Tidy or Gather
    // press, and the way to put them back on Undo.
    shapes: CardShapes;
    onShapesRestore?: (shapes: CardShapes) => void;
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
    // The board before the last Tidy or Gather press, for one level of
    // Undo. A reader's move or resize and a card coming or going clear it.
    undo?: { rows: RowsState; shapes: CardShapes };
    // Tidy's second step, waiting on the cards the first step resized, each
    // with the width its settled report comes at. `late` is set once
    // TIDY_WAIT_MS has passed since the press.
    tidy?: { press: number; awaited: Record<string, number>; late: boolean };
};

const EMPTY_BOARD: Board = { rows: emptyRows(), widgets: {}, z: {}, nextZ: 1, leaving: {} };

const isSmall = (widget: Widget | undefined) =>
    widget?.kind === 'key_number' || widget?.kind === 'text';

// The width a card keeps in its view. A sparkline stays at SPARK_W, and any
// other width is clamped to the view's range.
const widthIn = (widget: Widget, view: CardView | null, w: number, noted: boolean) => {
    if (isSparkline(widget, view, w, noted)) {
        return SPARK_W;
    }

    const { min, max } = widthRange(widget, view);

    return clamp(w, min, max);
};

const withRows = (board: Board, rows: RowsState): Board =>
    rows === board.rows ? board : { ...board, rows };

const viewIn = (widget: Widget, views: Record<string, CardView>) =>
    resolveCardView(widget, views[widget.id]).view;

const tidyContext = (
    state: RowsState,
    widgets: Record<string, Widget>,
    views: Record<string, CardView>,
    notes: Record<string, string>,
    cols: number,
): TidyContext => ({
    cols,
    widthRange: (id) => {
        const widget = widgets[id];

        return widget
            ? widthRange(widget, viewIn(widget, views))
            : { min: state.size[id].w, max: state.size[id].w };
    },
    floor: (id) => {
        const widget = widgets[id];

        return widget ? tidyFloor(widget, viewIn(widget, views)) : state.size[id].w;
    },
    small: (id) => isSmall(widgets[id]),
    sparkline: (id) => {
        const widget = widgets[id];

        return (
            !!widget && isSparkline(widget, viewIn(widget, views), state.size[id].w, !!notes[id])
        );
    },
});

// One turn's cards gathered, or the state itself when fewer than two of them
// are on the board or gathering moves none of them.
const gathered = (
    state: RowsState,
    widgets: Record<string, Widget>,
    ids: string[],
    cols: number,
): RowsState => {
    const onBoard = ids.filter((id) => state.size[id]);

    if (onBoard.length < 2) {
        return state;
    }

    const next = gather(state, onBoard, {
        cols: Math.max(cols, ARRIVAL_COLS),
        small: (id) => isSmall(widgets[id]),
    });

    return JSON.stringify(next.rows) === JSON.stringify(state.rows) ? state : next;
};

type SyncArgs = Required<
    Pick<UseSlotsArgs, 'widgets' | 'views' | 'notes' | 'turns' | 'replacedIds'>
> &
    Pick<UseSlotsArgs, 'initialLayout' | 'initialOrder' | 'initialPads'> & {
        cols: number;
        // When this sync ran, stamped on each card that leaves.
        at: number;
    };

// Feeds the widgets on the canvas to the rows: replacements take their old
// card's place, cards gone leave, a new save loads, and the rest arrive.
const sync = (prev: Board, args: SyncArgs): Board => {
    const {
        widgets,
        views,
        notes,
        turns,
        replacedIds,
        initialLayout,
        initialOrder,
        initialPads,
        cols,
        at,
    } = args;
    const byId: Record<string, Widget> = Object.fromEntries(widgets.map((w) => [w.id, w]));
    const viewOf = (widget: Widget) => viewIn(widget, views);
    const ctx = {
        cols: Math.max(cols, ARRIVAL_COLS),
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
            const pads: LoadedPads = {
                pads: initialPads,
                keyNumber: (id) => byId[id]?.kind === 'key_number',
            };
            const loaded = initialOrder
                ? rowsFromOrder(
                      named.map((w) => w.id),
                      initialOrder,
                      initialLayout,
                      pads,
                  )
                : rowsFromRects(
                      named.map((w) => ({ id: w.id, small: isSmall(w) })),
                      initialLayout,
                      pads,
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

        const w = widthIn(widget, viewOf(widget), size.w, !!notes[widget.id]);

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

    return {
        rows,
        widgets: byId,
        z,
        nextZ,
        leaving,
        opened: initialLayout,
        undo: rows === prev.rows ? prev.undo : undefined,
        tidy: prev.tidy,
    };
};

/**
 * Where every card sits, as a thin adapter over the Rows engine (`rows.ts`).
 * It feeds the engine the widgets as they stream in, a loaded save, each
 * card's fit, removals and replacements, and derives every card's rect at
 * the committed view width. A card taken off the canvas leaves the rows at
 * once and fades at its last rect, under its neighbours.
 */
export const useSlots = ({
    widgets,
    views,
    notes,
    turns,
    initialLayout,
    initialOrder,
    initialPads,
    viewCols,
    onLayoutChange,
    replacedIds,
    shapes,
    onShapesRestore,
}: UseSlotsArgs) => {
    const [board, setBoard] = useState<Board>(EMPTY_BOARD);

    // rAF-wrapped by the house convention.
    useEffect(() => {
        if (!viewCols) {
            return undefined;
        }

        let timer = 0;
        const frame = requestAnimationFrame(() => {
            // Stamped before the timer below is set, so the timer prunes
            // every card this sync takes off.
            const at = performance.now();

            setBoard((prev) =>
                sync(prev, {
                    widgets,
                    views,
                    notes,
                    turns,
                    replacedIds: replacedIds ?? {},
                    initialLayout,
                    initialOrder,
                    initialPads,
                    cols: viewCols,
                    at,
                }),
            );

            // Prunes whatever finished fading, and does nothing when no card
            // left.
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
    }, [
        widgets,
        views,
        notes,
        turns,
        viewCols,
        initialLayout,
        initialOrder,
        initialPads,
        replacedIds,
    ]);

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

    // A reader's move or resize ends the chance to undo the last press and
    // drops a pending second step of Tidy.
    const update = useCallback(
        (change: (rows: RowsState) => RowsState) =>
            setBoard((prev) => {
                const rows = change(prev.rows);

                return rows === prev.rows
                    ? prev
                    : { ...prev, rows, undo: undefined, tidy: undefined };
            }),
        [],
    );

    const fitCard = useCallback(
        (id: string, report: FitReport) =>
            setBoard((prev) => {
                const rows = fit(prev.rows, id, report);
                const { tidy } = prev;

                if (!tidy || !report.settled || tidy.awaited[id] !== report.width) {
                    return withRows(prev, rows);
                }

                const awaited = { ...tidy.awaited };

                delete awaited[id];

                return { ...prev, rows, tidy: { ...tidy, awaited } };
            }),
        [],
    );

    // Tidy's second step is late once TIDY_WAIT_MS has passed since the
    // press. It then levels only the rows whose cards have all reported.
    const tidyPress = board.tidy?.press;
    const tidyLate = board.tidy?.late;

    useEffect(() => {
        if (tidyPress === undefined || tidyLate) {
            return undefined;
        }

        const timer = window.setTimeout(
            () =>
                setBoard((prev) =>
                    prev.tidy?.press === tidyPress
                        ? { ...prev, tidy: { ...prev.tidy, late: true } }
                        : prev,
                ),
            TIDY_WAIT_MS,
        );

        return () => window.clearTimeout(timer);
    }, [tidyPress, tidyLate]);

    // The second step runs only on the rows the cards were last drawn from.
    // A card answers a changed `ask` value only, so a report queued in the
    // same commit must not clear an ask the step then sets to the same
    // number. When other changes are queued the step waits for their commit.
    useEffect(() => {
        const { tidy } = board;

        if (!tidy || (!tidy.late && Object.keys(tidy.awaited).length)) {
            return undefined;
        }

        const shown = board.rows;
        const frame = requestAnimationFrame(() =>
            setBoard((prev) => {
                if (!prev.tidy || prev.rows !== shown) {
                    return prev;
                }

                const awaited = Object.keys(prev.tidy.awaited);
                const rows = levelRows(
                    prev.rows,
                    awaited.length ? readyRows(prev.rows, awaited) : undefined,
                    viewCols,
                );

                return { ...prev, rows, tidy: undefined };
            }),
        );

        return () => cancelAnimationFrame(frame);
    }, [board, viewCols]);

    // Tidy canvas runs step one at once and step two once the resized cards
    // have measured themselves at their new widths.
    const tidy = (): BoardChange => {
        const current = board.rows;
        const ctx = tidyContext(current, board.widgets, views, notes, viewCols);

        if (
            !viewCols ||
            (tidyWidths(current, ctx) === current &&
                levelRows(current, undefined, viewCols) === current)
        ) {
            return 'unchanged';
        }

        const press = performance.now();

        setBoard((prev) => {
            const rows = tidyWidths(
                prev.rows,
                tidyContext(prev.rows, prev.widgets, views, notes, viewCols),
            );

            return {
                ...prev,
                rows,
                undo: { rows: prev.rows, shapes },
                tidy: { press, awaited: resizedCards(prev.rows, rows), late: false },
            };
        });

        return 'changed';
    };

    const canGather = (ids: string[]) =>
        !!viewCols && gathered(board.rows, board.widgets, ids, viewCols) !== board.rows;

    const gatherCards = (ids: string[]): BoardChange => {
        if (!canGather(ids)) {
            return 'unchanged';
        }

        setBoard((prev) => {
            const rows = gathered(prev.rows, prev.widgets, ids, viewCols);

            return rows === prev.rows
                ? prev
                : { ...prev, rows, undo: { rows: prev.rows, shapes }, tidy: undefined };
        });

        return 'changed';
    };

    // Puts back the rows, widths, pads, asks and shapes from before the last
    // press, in one commit, and drops a pending second step. Each card keeps
    // its present measurement (restoreChoices).
    const undo = (): BoardChange => {
        const { undo: before } = board;

        if (!before) {
            return 'unchanged';
        }

        setBoard((prev) =>
            prev.undo
                ? {
                      ...prev,
                      rows: restoreChoices(prev.rows, prev.undo.rows),
                      undo: undefined,
                      tidy: undefined,
                  }
                : prev,
        );
        onShapesRestore?.(before.shapes);

        return 'changed';
    };

    // Lifts a card above everything else (a grab), and it stays there.
    const raise = useCallback(
        (id: string) =>
            setBoard((prev) =>
                prev.z[id] === undefined
                    ? prev
                    : { ...prev, z: { ...prev.z, [id]: prev.nextZ }, nextZ: prev.nextZ + 1 },
            ),
        [],
    );

    // A reader's change to a card that moves no row, such as the rows a
    // table shows, ends the chance to undo as `update` does.
    const endUndo = useCallback(
        () =>
            setBoard((prev) =>
                prev.undo || prev.tidy ? { ...prev, undo: undefined, tidy: undefined } : prev,
            ),
        [],
    );

    return {
        slots,
        rows: board.rows,
        height,
        canUndo: !!board.undo,
        fitCard,
        update,
        endUndo,
        raise,
        actions: { tidy, undo, gather: gatherCards, canGather },
    };
};
