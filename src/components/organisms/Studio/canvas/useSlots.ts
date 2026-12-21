'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import {
    type Coming,
    type ComingType,
    ghostSizing,
    ghostSpan,
    kindOf,
    placeholderOf,
} from './comingGhosts';
import {
    arrivalWidths,
    type CardView,
    clamp,
    estimatedHeight,
    isSmallKind,
    isSparkline,
    LEAVE_MS,
    type Rect,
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
    type ArriveContext,
    type ArrivingCard,
    arrive,
    type Column,
    type DropTarget,
    emptyRows,
    type FitReport,
    fit,
    gather,
    type LoadedPads,
    moveTo,
    originOf,
    readingOrder,
    rectsOf,
    remove,
    rename,
    replaceOutline,
    restoreChoices,
    type RowsState,
    rowsFromOrder,
    rowsFromRects,
    sameLayout,
    saveOf,
    setWidth,
} from './rows';
import { levelRows, readyRows, resizedCards, type TidyContext, tidyWidths } from './rowsTidy';
import type { CardShapes } from '../hooks/useCanvasDocument';

import type { CardLayout } from '@/lib/chat/history';
import type { Widget } from '@/lib/chat/widgets';
import { standingFor } from '@/lib/studio/cardIdentity';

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
    // Draws every card on a line of its own in reading order (oneColumn),
    // the Prompt layout on a phone, with key numbers and notes as wide as the
    // column. The rows and the save are unchanged.
    column?: boolean;
    // Reports the board after every change, for persistence.
    onLayoutChange?: (saved: SavedBoard) => void;
    // Cards that replaced another, new id → old id. Each takes the old
    // card's place and width.
    replacedIds?: Record<string, string>;
    // The stored card shapes, kept with the board before a Tidy or Gather
    // press, and the way to put them back on Undo.
    shapes: CardShapes;
    onShapesRestore?: (shapes: CardShapes) => void;
    // The cards a running turn has announced (comingCards.ts). Each stands
    // in the rows as a card of its turn until the card that names it lands
    // in its place. An expected one stands only where it moves no card,
    // decided once, when it comes.
    coming?: readonly Coming[];
    // The card each turn was asked about, by turn. A turn with no card or
    // placeholder on the board goes to the row of that card, or of the card
    // that replaced it (replacedIds), while it stands.
    anchors?: Readonly<Record<number, string>>;
};

/** A placeholder as the board draws it: its rect, its id in the rows
 *  (`key`), whether it outlines a card the answer is only expected to draw
 *  (`expected`) and, if so, whether its turn looks for data (`sought`,
 *  comingCards.ts), and whether it is fading (under the card that took its
 *  place, which makes it `taken`, or where it stood). */
export type GhostSlot = Rect & {
    id: string;
    key: string;
    turn: number;
    type: ComingType;
    title: string;
    expected: boolean;
    sought: boolean;
    leaving: boolean;
    taken: boolean;
};

const NO_COMING: readonly Coming[] = [];
const NO_ANCHORS: Readonly<Record<number, string>> = {};
const NONE_CLAIMED: ReadonlySet<string> = new Set();

// The rows id a placeholder stands under. Card ids are harness component
// ids (`cmp_…`) and `text-<uuid>`, so none starts with `coming:`. Step ids
// and so placeholder ids repeat from one turn to the next, so the key holds
// the turn, and a card can name only a placeholder of its own turn.
const ghostKey = (turn: number, id: string) => `coming:${turn}:${id}`;
const keyOf = (ghost: Coming) => ghostKey(ghost.turn, ghost.id);

const ghostSmall = (ghost: Coming | undefined) => !!ghost && kindOf(ghost.type) === 'key_number';

// A key number or a note, and a key number's placeholder, which holds a key
// number's place. Arrival and Tidy read this one rule.
const smallIn =
    (widgets: Record<string, Widget>, ghosts: Record<string, Coming>) => (id: string) =>
        widgets[id] ? isSmall(widgets[id]) : ghostSmall(ghosts[id]);

// A placeholder that left the rows, drawn for LEAVE_MS at the rect of the
// card that took its place (`under`) while that card stands, and otherwise
// at `rect`, where it last stood.
type GhostLeaving = { ghost: Coming; under: string | null; rect: Rect; at: number };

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
    // The placeholders standing in the rows, by their rows id (ghostKey).
    // The rows engine holds them as cards with no widget.
    ghosts: Record<string, Coming>;
    // The expected cards left out when they came, by the rows id they would
    // stand under, while `coming` lists them.
    refused: ReadonlySet<string>;
    // The placeholders fading, by their rows id.
    ghostsLeaving: Record<string, GhostLeaving>;
    // The cards that took their placeholder's place in the board's last
    // sync, which arrive with no wave and no view move.
    claimed: ReadonlySet<string>;
    // The cards of the board's last sync that redrew a card in its place
    // while naming a placeholder of their turn, which left where it stood.
    // The view goes to them, since it went to the placeholder.
    redrawn: ReadonlySet<string>;
    // The saved layout the board was last loaded from.
    opened?: CardLayout;
    // The board before the last Tidy or Gather press, for one level of
    // Undo. A reader's move or resize and a change to a card clear it. A
    // placeholder arriving, moving or leaving keeps it.
    undo?: { rows: RowsState; shapes: CardShapes };
    // Tidy's second step, waiting on the cards the first step resized, each
    // with the width its settled report comes at. `late` is set once
    // TIDY_WAIT_MS has passed since the press.
    tidy?: { press: number; awaited: Record<string, number>; late: boolean };
};

const EMPTY_BOARD: Board = {
    rows: emptyRows(),
    widgets: {},
    z: {},
    nextZ: 1,
    leaving: {},
    ghosts: {},
    refused: NONE_CLAIMED,
    ghostsLeaving: {},
    claimed: NONE_CLAIMED,
    redrawn: NONE_CLAIMED,
};

// The rows with every placeholder taken out, which a save is written from.
// Returns the state itself when no placeholder stands.
const withoutGhosts = (state: RowsState, ghosts: Record<string, Coming>): RowsState =>
    Object.keys(ghosts).reduce((rows, id) => remove(rows, id), state);

const isSmall = (widget: Widget | undefined) => !!widget && isSmallKind(widget.kind);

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

// The widths a fresh card may take in its view, and its height at each.
const cardSizing = (widget: Widget, views: Record<string, CardView>) => {
    const resolved = resolveCardView(widget, views[widget.id]);
    const { w } = spawnSpan(widget, resolved);

    return {
        ...arrivalWidths(widget.kind, w, widthRange(widget, resolved.view)),
        heightAt: (at: number) => estimatedHeight(widget, resolved, at),
    };
};

const arrivingCard = (
    widget: Widget,
    turn: number | undefined,
    views: Record<string, CardView>,
): ArrivingCard => ({
    id: widget.id,
    turn,
    small: isSmall(widget),
    ...spawnSpan(widget, resolveCardView(widget, views[widget.id])),
    sizing: cardSizing(widget, views),
});

const arrivingGhost = (ghost: Coming): ArrivingCard => ({
    id: keyOf(ghost),
    turn: ghost.turn,
    small: ghostSmall(ghost),
    ...ghostSpan(ghost),
    sizing: ghostSizing(ghost),
});

// What the arrival rule reads of the cards and placeholders on the board.
const arriveContext = (
    widgets: Record<string, Widget>,
    ghosts: Record<string, Coming>,
    turns: Record<string, number>,
    views: Record<string, CardView>,
    cols: number,
): ArriveContext => ({
    cols: Math.max(cols, ARRIVAL_COLS),
    turnOf: (id) => turns[id] ?? ghosts[id]?.turn,
    small: smallIn(widgets, ghosts),
    outline: (id) => !!ghosts[id],
    widths: (id) =>
        widgets[id]
            ? cardSizing(widgets[id], views)
            : ghosts[id]
              ? ghostSizing(ghosts[id])
              : undefined,
});

const tidyContext = (
    state: RowsState,
    widgets: Record<string, Widget>,
    ghosts: Record<string, Coming>,
    views: Record<string, CardView>,
    notes: Record<string, string>,
    cols: number,
): TidyContext => ({
    cols,
    small: smallIn(widgets, ghosts),
    sizing: (id) => {
        const widget = widgets[id];

        if (!widget) {
            return null;
        }

        const resolved = resolveCardView(widget, views[id]);

        if (isSparkline(widget, resolved.view, state.size[id].w, !!notes[id])) {
            return null;
        }

        const min = tidyFloor(widget, resolved.view);
        const { max } = widthRange(widget, resolved.view);

        return {
            start: clamp(spawnSpan(widget, resolved).w, min, max),
            min,
            max,
            heightAt: (w) => estimatedHeight(widget, resolved, w),
        };
    },
});

// One turn's cards gathered, or the state itself when they follow one another
// in reading order already.
const gathered = (
    state: RowsState,
    widgets: Record<string, Widget>,
    ids: string[],
    cols: number,
): RowsState => {
    const onBoard = new Set(ids.filter((id) => state.size[id]));
    const order = readingOrder(state.rows);
    const first = order.findIndex((id) => onBoard.has(id));

    if (order.slice(first, first + onBoard.size).every((id) => onBoard.has(id))) {
        return state;
    }

    return gather(state, [...onBoard], {
        cols: Math.max(cols, ARRIVAL_COLS),
        small: (id) => isSmall(widgets[id]),
    });
};

type SyncArgs = Required<
    Pick<
        UseSlotsArgs,
        'widgets' | 'views' | 'notes' | 'turns' | 'replacedIds' | 'coming' | 'anchors'
    >
> &
    Pick<UseSlotsArgs, 'initialLayout' | 'initialOrder' | 'initialPads'> & {
        cols: number;
        column: Column;
        // When this sync ran, stamped on each card that leaves.
        at: number;
    };

// Each turn's anchor followed to the card standing for it on the board, its
// replacement when the answer redrew it under a new id. A turn whose anchor
// has left the board has none.
const standingAnchors = (
    anchors: Readonly<Record<number, string>>,
    rows: RowsState,
    replacedIds: Readonly<Record<string, string>>,
): Record<number, string> => {
    const standing: Record<number, string> = {};
    const onBoard = { has: (id: string) => !!rows.size[id] };

    for (const [turn, id] of Object.entries(anchors)) {
        const card = standingFor(id, onBoard, replacedIds);

        if (card) {
            standing[Number(turn)] = card;
        }
    }

    return standing;
};

// The loading save with each saved card id followed to the card standing for
// it on the board, so a replacement that reached the canvas before the save
// loaded takes its predecessor's row, size and pad. An id with no standing
// card keeps its saved id.
const standingSave = (
    args: Pick<SyncArgs, 'initialLayout' | 'initialOrder' | 'initialPads' | 'replacedIds'>,
    byId: Readonly<Record<string, Widget>>,
): Pick<SyncArgs, 'initialLayout' | 'initialOrder' | 'initialPads'> => {
    const { initialLayout, initialOrder, initialPads, replacedIds } = args;
    const onBoard = { has: (id: string) => !!byId[id] };
    const standing = (id: string) => standingFor(id, onBoard, replacedIds) ?? id;
    const rekey = <T>(record: Record<string, T> | undefined) =>
        record &&
        Object.fromEntries(Object.entries(record).map(([id, value]) => [standing(id), value]));

    return {
        initialLayout: rekey(initialLayout),
        initialOrder: initialOrder?.map((row) => row.map((cell) => cell.map(standing))),
        initialPads: rekey(initialPads),
    };
};

// Whether every card of `before` is drawn at the same rect in `after`.
const movesNoCard = (
    before: RowsState,
    after: RowsState,
    cols: number,
    column: Column,
): boolean => {
    const was = rectsOf(before, cols, { column }).rects;
    const now = rectsOf(after, cols, { column }).rects;

    return Object.entries(was).every(
        ([id, { col, row, w, h }]) =>
            now[id].col === col && now[id].row === row && now[id].w === w && now[id].h === h,
    );
};

// The rows with an expected card's outline seated by the arrival rule, or null
// where it would move a card. The card may never be drawn, so its outline
// stands only where it moves nothing (movesNoCard).
const seatExpected = (
    rows: RowsState,
    ghost: Coming,
    ctx: ArriveContext,
    anchors: Record<number, string>,
    cols: number,
    column: Column,
): RowsState | null => {
    const seated = arrive(rows, [arrivingGhost(ghost)], ctx, anchors);

    return movesNoCard(rows, seated, cols, column) ? seated : null;
};

// Feeds the widgets on the canvas to the rows: replacements take their old
// card's place, a card that names a standing placeholder takes its place,
// the first card of a turn that announced none takes its expected card's,
// cards gone leave, a new save loads, the rest and new placeholders arrive,
// and placeholders that left `coming` leave. Arriving before the departed
// placeholders leave keeps a turn whose placeholder ids change in one
// update in its place, since the turn always has a member.
const sync = (prev: Board, args: SyncArgs): Board => {
    const { widgets, views, notes, turns, replacedIds, coming, anchors, cols, column, at } = args;
    const byId: Record<string, Widget> = Object.fromEntries(widgets.map((w) => [w.id, w]));
    const loading = args.initialLayout !== prev.opened;
    const { initialLayout, initialOrder, initialPads } = loading
        ? standingSave(args, byId)
        : { initialLayout: undefined, initialOrder: undefined, initialPads: undefined };
    const viewOf = (widget: Widget) => viewIn(widget, views);
    const ghosts = { ...prev.ghosts };
    const ghostsLeaving = { ...prev.ghostsLeaving };
    let ghostsChanged = false;
    const ctx = arriveContext(byId, ghosts, turns, views, cols);
    const z = { ...prev.z };
    let { rows, nextZ } = prev;
    const leaving = { ...prev.leaving };
    // The cards this sync seated in a replaced card's place.
    const replaced = new Set<string>();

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
        replaced.add(to);
    }

    // A card that names a placeholder of its turn standing in the rows takes
    // its place (replaceOutline). A card that redrew a card in that card's
    // place leaves the placeholder where it stood. A card that names none the
    // board holds takes the place of its turn's expected card, which its
    // arrival ended, in the same way, and with no such outline arrives as any
    // card does. A card is claimed only at the placeholder's corner. Placed
    // elsewhere, it arrives as a new card and the placeholder fades where it
    // stood.
    const listed = new Set(coming.map(keyOf));
    const expectedKey = (turn: number) =>
        Object.keys(ghosts).find(
            (key) => ghosts[key].expected && ghosts[key].turn === turn && !listed.has(key),
        );
    const named = new Set<string>();
    const claimed: string[] = [];
    const redrawn: string[] = [];
    let stood: Record<string, Rect> | null = null;

    for (const widget of widgets) {
        const id = placeholderOf(widget);
        const turn = turns[widget.id];

        if (turn === undefined) {
            continue;
        }

        const own = id ? ghostKey(turn, id) : undefined;

        if (own) {
            named.add(own);
        }

        const key = own && ghosts[own] ? own : expectedKey(turn);

        if (!key || !rows.size[key]) {
            continue;
        }

        const ghost = ghosts[key];

        if (rows.size[widget.id]) {
            if (replaced.has(widget.id)) {
                stood ??= rectsOf(rows, cols, { column }).rects;
                ghostsLeaving[key] = { ghost, under: null, rect: stood[key], at };
                delete ghosts[key];
                rows = remove(rows, key);
                redrawn.push(widget.id);
                ghostsChanged = true;
            }

            continue;
        }

        const before = rectsOf(rows, cols, { column }).rects;
        const from = before[key];

        stood ??= before;
        rows = replaceOutline(rows, key, arrivingCard(widget, turn, views), ctx, {
            keepsWidth: kindOf(ghost.type) === widget.kind,
            anchor: standingAnchors(anchors, rows, replacedIds)[turn],
        });

        const to = rectsOf(rows, cols, { column }).rects[widget.id];
        const stays = to.col === from.col && to.row === from.row;

        ghostsLeaving[key] = { ghost, under: stays ? widget.id : null, rect: stood[key], at };
        delete ghosts[key];
        ghostsChanged = true;

        if (stays) {
            claimed.push(widget.id);
        }
    }

    const gone = Object.keys(rows.size).filter((id) => !byId[id] && !ghosts[id]);

    if (gone.length) {
        const { rects } = rectsOf(rows, cols, { column });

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

            // A card saved at a width it does not read at keeps it, so the
            // board opens as it was left.
            for (const [id, size] of Object.entries(loaded.size)) {
                if (widthIn(byId[id], viewOf(byId[id]), size.w, !!notes[id]) !== size.w) {
                    loaded.size[id] = { ...size, held: true };
                }
            }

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

            return saved
                ? { id: w.id, turn: turns[w.id], small: isSmall(w), w: saved.w, h: saved.h }
                : arrivingCard(w, turns[w.id], views);
        });

    // Placeholders that left `coming` with no card fade where they stood.
    const departed = Object.keys(ghosts).filter((key) => !listed.has(key));
    const last = departed.length ? rectsOf(rows, cols, { column }).rects : {};
    const leave = (key: string) => {
        const ghost = ghosts[key];

        ghostsLeaving[key] = { ghost, under: null, rect: last[key], at };
        delete ghosts[key];
        ghostsChanged = true;
    };

    // A new placeholder takes the place of one of its turn that departed in
    // the same update, so the turn keeps its place. The others arrive after
    // the new cards, as cards of their turn. One whose card is on the canvas
    // already is not drawn again.
    const guesses: Coming[] = [];

    for (const ghost of coming) {
        const key = keyOf(ghost);

        if (named.has(key)) {
            continue;
        }

        if (ghosts[key]) {
            if (ghosts[key] !== ghost) {
                ghosts[key] = ghost;
                ghostsChanged = true;
            }

            continue;
        }

        if (ghost.expected) {
            guesses.push(ghost);
            continue;
        }

        const heir = departed.findIndex((old) => ghosts[old]?.turn === ghost.turn);

        ghosts[key] = ghost;
        delete ghostsLeaving[key];
        ghostsChanged = true;

        if (heir >= 0) {
            const [old] = departed.splice(heir, 1);

            rows = replaceOutline(rows, old, arrivingGhost(ghost), ctx, {
                keepsWidth: kindOf(ghosts[old].type) === kindOf(ghost.type),
                anchor: standingAnchors(anchors, rows, replacedIds)[ghost.turn],
            });
            leave(old);
            continue;
        }

        arriving.push(arrivingGhost(ghost));
    }

    if (arriving.length) {
        rows = arrive(rows, arriving, ctx, standingAnchors(anchors, rows, replacedIds));
    }

    // An expected card's outline left out when it came stays out, also once
    // the cards it would have moved have gone.
    const refused = new Set([...prev.refused].filter((key) => listed.has(key)));

    for (const ghost of guesses) {
        const key = keyOf(ghost);

        if (refused.has(key)) {
            continue;
        }

        const seated = seatExpected(
            rows,
            ghost,
            ctx,
            standingAnchors(anchors, rows, replacedIds),
            cols,
            column,
        );

        if (seated) {
            rows = seated;
            ghosts[key] = ghost;
            delete ghostsLeaving[key];
            ghostsChanged = true;
        } else {
            refused.add(key);
        }
    }

    const sameRefused =
        refused.size === prev.refused.size && [...refused].every((key) => prev.refused.has(key));

    // The rest of the departed leave last, so a turn they shared with new
    // placeholders or cards always has a member, and their rows close.
    for (const key of departed) {
        leave(key);
        rows = remove(rows, key);
    }

    for (const widget of widgets) {
        const size = rows.size[widget.id];

        if (!size) {
            continue;
        }

        const w = size.held ? size.w : widthIn(widget, viewOf(widget), size.w, !!notes[widget.id]);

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

    if (
        rows === prev.rows &&
        sameWidgets &&
        sameLeaving &&
        sameRefused &&
        !ghostsChanged &&
        !loading
    ) {
        return prev;
    }

    return {
        rows,
        widgets: byId,
        z,
        nextZ,
        leaving,
        ghosts: ghostsChanged ? ghosts : prev.ghosts,
        refused: sameRefused ? prev.refused : refused,
        ghostsLeaving: ghostsChanged ? ghostsLeaving : prev.ghostsLeaving,
        claimed: claimed.length ? new Set(claimed) : NONE_CLAIMED,
        redrawn: redrawn.length ? new Set(redrawn) : NONE_CLAIMED,
        opened: args.initialLayout,
        undo:
            rows === prev.rows ||
            sameLayout(withoutGhosts(rows, ghosts), withoutGhosts(prev.rows, prev.ghosts))
                ? prev.undo
                : undefined,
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
    column = false,
    onLayoutChange,
    replacedIds,
    shapes,
    onShapesRestore,
    coming = NO_COMING,
    anchors = NO_ANCHORS,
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
                    coming,
                    anchors,
                    initialLayout,
                    initialOrder,
                    initialPads,
                    cols: viewCols,
                    // The cards this sync takes off the board are still
                    // drawn as they stood.
                    column:
                        column &&
                        smallIn(
                            {
                                ...prev.widgets,
                                ...Object.fromEntries(widgets.map((w) => [w.id, w])),
                            },
                            prev.ghosts,
                        ),
                    at,
                }),
            );

            // Prunes whatever finished fading, cards and placeholders, and
            // does nothing when none left.
            timer = window.setTimeout(() => {
                const now = performance.now();

                setBoard((prev) => {
                    const kept = Object.entries(prev.leaving).filter(
                        ([, gone]) => now - gone.at < LEAVE_MS,
                    );
                    const keptGhosts = Object.entries(prev.ghostsLeaving).filter(
                        ([, gone]) => now - gone.at < LEAVE_MS,
                    );

                    return kept.length === Object.keys(prev.leaving).length &&
                        keptGhosts.length === Object.keys(prev.ghostsLeaving).length
                        ? prev
                        : {
                              ...prev,
                              leaving: Object.fromEntries(kept),
                              ghostsLeaving: Object.fromEntries(keptGhosts),
                          };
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
        column,
        initialLayout,
        initialOrder,
        initialPads,
        replacedIds,
        coming,
        anchors,
    ]);

    const drawnColumn = useMemo<Column>(
        () => column && smallIn(board.widgets, board.ghosts),
        [column, board.widgets, board.ghosts],
    );
    const { rects, height } = useMemo(
        () =>
            viewCols
                ? rectsOf(board.rows, viewCols, { column: drawnColumn })
                : { rects: {}, height: 0 },
        [board.rows, viewCols, drawnColumn],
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

    const ghosts = useMemo(() => {
        const drawn: GhostSlot[] = [];

        for (const [key, ghost] of Object.entries(board.ghosts)) {
            const rect = rects[key];

            if (rect) {
                drawn.push({
                    ...rect,
                    id: ghost.id,
                    key,
                    turn: ghost.turn,
                    type: ghost.type,
                    title: ghost.title,
                    expected: !!ghost.expected,
                    sought: !!ghost.sought,
                    leaving: false,
                    taken: false,
                });
            }
        }

        for (const [key, { ghost, under, rect }] of Object.entries(board.ghostsLeaving)) {
            const card = under ? rects[under] : undefined;

            drawn.push({
                ...(card ?? rect),
                id: ghost.id,
                key,
                turn: ghost.turn,
                type: ghost.type,
                title: ghost.title,
                expected: !!ghost.expected,
                sought: !!ghost.sought,
                leaving: true,
                taken: !!card,
            });
        }

        return drawn;
    }, [rects, board.ghosts, board.ghostsLeaving]);

    // A save is written from the rows with the placeholders taken out, so it
    // has no holes. While placeholders stand, and at the change that takes
    // the last of them, a save equal to the last one is not sent again, so
    // an outline arriving, moving or leaving writes nothing.
    const sent = useRef<{ json: string; ghosts: boolean } | null>(null);

    useEffect(() => {
        if (!onLayoutChange || !viewCols) {
            return;
        }

        const standing = Object.keys(board.ghosts).length > 0;
        const saved = saveOf(withoutGhosts(board.rows, board.ghosts), viewCols);
        const json = JSON.stringify(saved);
        const repeat = (standing || !!sent.current?.ghosts) && sent.current?.json === json;

        sent.current = { json, ghosts: standing };

        if (!repeat) {
            onLayoutChange(saved);
        }
    }, [board.rows, board.ghosts, viewCols, onLayoutChange]);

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
        const pack = ({ rows, widgets: cards, ghosts: outlines }: Board) =>
            tidyWidths(rows, tidyContext(rows, cards, outlines, views, notes, viewCols));

        if (!viewCols) {
            return 'unchanged';
        }

        const packed = pack(board);

        if (packed === current && levelRows(current, undefined, viewCols) === current) {
            return 'unchanged';
        }

        const press = performance.now();

        setBoard((prev) => {
            const rows = prev === board ? packed : pack(prev);

            return {
                ...prev,
                rows,
                undo: { rows: prev.rows, shapes },
                tidy: { press, awaited: resizedCards(prev.rows, rows), late: false },
            };
        });

        return 'changed';
    };

    // A group whose turn has placeholders standing does not gather, since
    // its later cards would land apart from it.
    const canGather = (ids: string[]) => {
        const running = new Set(Object.values(board.ghosts).map((ghost) => ghost.turn));

        return (
            !!viewCols &&
            !ids.some((id) => running.has(turns[id])) &&
            gathered(board.rows, board.widgets, ids, viewCols) !== board.rows
        );
    };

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
    // its present measurement (restoreChoices). A placeholder standing at
    // the press goes back to its place then, and one that arrived since
    // lands again by the arrival rule, as a card of its turn. An expected
    // card's outline that arrived since and would move a card there is left
    // out, as in sync.
    const undo = (): BoardChange => {
        const { undo: before } = board;

        if (!before) {
            return 'unchanged';
        }

        setBoard((prev) => {
            if (!prev.undo) {
                return prev;
            }

            const snapshot = prev.undo.rows;
            const since = readingOrder(prev.rows.rows).filter(
                (id) => prev.ghosts[id] && !snapshot.size[id],
            );
            const restored = restoreChoices(
                since.reduce((rows, id) => remove(rows, id), prev.rows),
                snapshot,
            );

            if (!since.length) {
                return { ...prev, rows: restored, undo: undefined, tidy: undefined };
            }

            const ctx = arriveContext(prev.widgets, prev.ghosts, turns, views, viewCols);
            const standing = standingAnchors(anchors, restored, replacedIds ?? {});
            const ghosts = { ...prev.ghosts };
            const refused = new Set(prev.refused);
            let rows = arrive(
                restored,
                since.filter((id) => !ghosts[id].expected).map((id) => arrivingGhost(ghosts[id])),
                ctx,
                standing,
            );

            for (const id of since.filter((key) => ghosts[key].expected)) {
                const seated = seatExpected(rows, ghosts[id], ctx, standing, viewCols, drawnColumn);

                if (seated) {
                    rows = seated;
                } else {
                    delete ghosts[id];
                    refused.add(id);
                }
            }

            return { ...prev, rows, ghosts, refused, undo: undefined, tidy: undefined };
        });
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
        ghosts,
        claimed: board.claimed,
        redrawn: board.redrawn,
        rows: board.rows,
        height,
        drawnColumn,
        canUndo: !!board.undo,
        fitCard,
        update,
        endUndo,
        raise,
        actions: { tidy, undo, gather: gatherCards, canGather },
    };
};
