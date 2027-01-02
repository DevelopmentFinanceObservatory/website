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
    type CardView,
    clamp,
    estimatedBand,
    isSmallKind,
    isSparkline,
    LAND_MS,
    LEAVE_MS,
    type Rect,
    resolveCardView,
    type Slot,
    type Slots,
    SPAN_DEFAULT,
    SPARK_W,
    spawnSpan,
    tidyFloor,
    widthRange,
    WIPE_MS,
} from './layout';
import {
    claim,
    type Column,
    type DropTarget,
    emptyRows,
    type FitReport,
    fit,
    type LoadedPads,
    measuredAt,
    originOf,
    putAt,
    readingOrder,
    rectsOf,
    remove,
    rename,
    restoreChoices,
    type RowsState,
    rowsFromOrder,
    rowsFromRects,
    sameLayout,
    saveOf,
    setWidth,
    withMarks,
} from './rows';
import {
    claimSizedRows,
    followers,
    giveWay,
    gather,
    insertCards,
    isStretched,
    levelRows,
    measuredRows,
    type NewCard,
    packRows,
    releaseRows,
    settleRows,
    takesWidth,
    type TidyContext,
    type TidySizing,
    tidyWidths,
} from './rowsTidy';
import type { CardShapes } from '../hooks/useCanvasDocument';

import type { CardLayout, ReaderMarks } from '@/lib/chat/history';
import type { Widget } from '@/lib/chat/widgets';
import { standingFor } from '@/lib/studio/cardIdentity';

export type SavedBoard = {
    layout: CardLayout;
    order: string[][][];
    pads?: Record<string, number>;
    mine: ReaderMarks;
};

// What a board action did: 'unchanged' when the board was left as it was.
export type BoardChange = 'changed' | 'unchanged';

// The width a phone's column packs its lines for when the board has not been
// drawn in rows. The column draws none of them, and the save holds them.
const COLUMN_PACK_COLS = 46;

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
    // The cards the reader moved or resized. A save without them has them read
    // from the widths (claimSizedRows), and from the heights and row counts it
    // holds (`shapes`, `initialPads`), which each count as the reader's.
    initialMine?: ReaderMarks;
    // The loaded cards whose saved height only holds their place until they
    // have measured themselves.
    fromContent?: readonly string[];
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
    // in its place. A turn's expected ones stand only where they change no card
    // outside the line they join, decided once, when they come.
    coming?: readonly Coming[];
    // The card each turn was asked about, by turn. A turn with no card or
    // placeholder on the board goes to the row of that card, or of the card
    // that replaced it (replacedIds), while it stands.
    anchors?: Readonly<Record<number, string>>;
};

/** A placeholder as the board draws it: its rect, its id in the rows
 *  (`key`), the kind a planned one was first expected to be (`guess`),
 *  whether it outlines a card the answer is only expected to draw
 *  (`expected`) and, if so, whether its turn looks for data (`sought`,
 *  comingCards.ts), whether it is fading (`leaving`), and whether it fades
 *  under the card that took its place (`taken`). `mark` names the element
 *  that draws it, which a placeholder that takes another's place keeps, and
 *  `order` its place in the batch it came in. */
export type GhostSlot = Rect & {
    id: string;
    key: string;
    turn: number;
    type: ComingType;
    title: string;
    guess: ComingType;
    expected: boolean;
    sought: boolean;
    leaving: boolean;
    taken: boolean;
    mark: number;
    order: number;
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

// The cards a phone's column of `cols` draws at its full width: a key number, a
// note, a key number's placeholder, and any card or placeholder packed narrower
// than the column. A width the reader chose stays, a sparkline's among them.
const fillsIn =
    ({ widgets, ghosts, rows }: Pick<Board, 'widgets' | 'ghosts' | 'rows'>, cols: number) =>
    (id: string) => {
        const widget = widgets[id];
        const size = rows.size[id];

        return (
            (widget ? isSmall(widget) : ghostSmall(ghosts[id])) ||
            (!!size && size.mine !== 'sized' && size.w < cols)
        );
    };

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
    // The view width the rows are packed for and drawn at. A new width is
    // taken up together with the lines packed for it.
    cols: number;
    widgets: Record<string, Widget>;
    z: Record<string, number>;
    nextZ: number;
    // Counts the changes to the cards themselves: one that came, went or was
    // replaced, and a reader's move, resize, Tidy, Gather or Undo.
    changes: number;
    leaving: Record<string, Leaving>;
    // Each placeholder's `mark` and `order` (GhostSlot), by its rows id.
    marks: Record<string, { mark: number; order: number }>;
    nextMark: number;
    // The placeholders standing in the rows, by their rows id (ghostKey).
    // The rows engine holds them as cards with no widget.
    ghosts: Record<string, Coming>;
    // When each placeholder in the rows that `coming` lists no more was first
    // missed, by its rows id. It leaves LAND_MS later.
    missed: Readonly<Record<string, number>>;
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
    // The cards that name a placeholder, by when each came, until their wipe
    // has run.
    landing: Readonly<Record<string, number>>;
    // The saved layout the board was last loaded from.
    opened?: CardLayout;
    // The board before the last Tidy or Gather press, for one level of
    // Undo. A reader's move or resize, a change to a card and a new view
    // width clear it. A placeholder arriving, moving or leaving keeps it.
    undo?: { rows: RowsState; shapes: CardShapes };
};

const EMPTY_BOARD: Board = {
    rows: emptyRows(),
    cols: 0,
    widgets: {},
    z: {},
    nextZ: 1,
    changes: 0,
    leaving: {},
    marks: {},
    nextMark: 1,
    ghosts: {},
    missed: {},
    refused: NONE_CLAIMED,
    ghostsLeaving: {},
    claimed: NONE_CLAIMED,
    redrawn: NONE_CLAIMED,
    landing: {},
};

// The rows with the placeholders of `keys` taken out and the lines they leave
// packed, together with the rows of `loose`, or with every row where it is null.
const withoutGhosts = (
    state: RowsState,
    keys: string[],
    ctx: TidyContext,
    loose: ReadonlySet<string> | null = new Set(),
): RowsState => {
    const ids = new Set(loose ?? []);
    let next = state;

    for (const key of keys) {
        const r = next.rows.findIndex((row) => row.some((cell) => cell.includes(key)));

        followers(next.rows, r, ctx).forEach((id) => ids.add(id));
        next = remove(next, key);
    }

    return !loose || ids.size ? packRows(next, ctx, loose ? ids : undefined) : next;
};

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

// The widths a card may take in its view, and its heights at each.
const cardSizing = (widget: Widget, views: Record<string, CardView>): TidySizing => {
    const resolved = resolveCardView(widget, views[widget.id]);
    const min = tidyFloor(widget, resolved.view);
    const { max } = widthRange(widget, resolved.view);

    return {
        start: clamp(spawnSpan(widget, resolved).w, min, max),
        min,
        max,
        bandAt: (w) => estimatedBand(widget, resolved, w),
    };
};

const newCard = (widget: Widget, views: Record<string, CardView>): NewCard => ({
    id: widget.id,
    ...spawnSpan(widget, resolveCardView(widget, views[widget.id])),
});

const newGhost = (ghost: Coming): NewCard => ({ id: keyOf(ghost), ...ghostSpan(ghost) });

// What packing reads of the cards and placeholders on the board. A placeholder
// packs as the card it stands for.
const packContext = (
    {
        widgets,
        ghosts,
        turns,
        views,
        notes,
    }: Pick<Board, 'widgets' | 'ghosts'> & Pick<UseSlotsArgs, 'turns' | 'views' | 'notes'>,
    cols: number,
): TidyContext => ({
    cols,
    kind: (id) => widgets[id]?.kind ?? kindOf(ghosts[id].type),
    turnOf: (id) => turns[id] ?? ghosts[id]?.turn,
    sizing: (id, w) => {
        const widget = widgets[id];

        if (!widget) {
            return ghostSizing(ghosts[id]);
        }

        return isSparkline(widget, viewIn(widget, views), w, !!notes[id])
            ? null
            : cardSizing(widget, views);
    },
});

// `items` in groups of one key, in the order each key first comes.
const groupedBy = <T, K>(items: T[], keyFor: (item: T) => K): Map<K, T[]> => {
    const groups = new Map<K, T[]>();

    for (const item of items) {
        const key = keyFor(item);

        groups.set(key, [...(groups.get(key) ?? []), item]);
    }

    return groups;
};

// Whether the cards of `ids` on the board follow one another in reading order.
const together = (state: RowsState, ids: string[]): boolean => {
    const onBoard = new Set(ids.filter((id) => state.size[id]));
    const order = readingOrder(state.rows);
    const first = order.findIndex((id) => onBoard.has(id));

    return order.slice(first, first + onBoard.size).every((id) => onBoard.has(id));
};

type SyncArgs = Required<
    Pick<
        UseSlotsArgs,
        'widgets' | 'views' | 'notes' | 'turns' | 'replacedIds' | 'coming' | 'anchors'
    >
> &
    Pick<
        UseSlotsArgs,
        'initialLayout' | 'initialOrder' | 'initialPads' | 'initialMine' | 'fromContent'
    > & {
        // The cards the save holds a shape for, by saved id.
        shapedIds: readonly string[];
        // The width the board is drawn at.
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
// loaded takes its predecessor's row, size, pad and mark. An id with no standing
// card keeps its saved id.
const standingSave = (
    args: Pick<
        SyncArgs,
        | 'initialLayout'
        | 'initialOrder'
        | 'initialPads'
        | 'initialMine'
        | 'fromContent'
        | 'replacedIds'
        | 'shapedIds'
    >,
    byId: Readonly<Record<string, Widget>>,
): Pick<
    SyncArgs,
    'initialLayout' | 'initialOrder' | 'initialPads' | 'initialMine' | 'fromContent' | 'shapedIds'
> => {
    const {
        initialLayout,
        initialOrder,
        initialPads,
        initialMine,
        fromContent,
        replacedIds,
        shapedIds,
    } = args;
    const onBoard = { has: (id: string) => !!byId[id] };
    const standing = (id: string) => standingFor(id, onBoard, replacedIds) ?? id;
    const rekey = <T>(record: Record<string, T> | undefined) =>
        record &&
        Object.fromEntries(Object.entries(record).map(([id, value]) => [standing(id), value]));

    return {
        initialLayout: rekey(initialLayout),
        initialOrder: initialOrder?.map((row) => row.map((cell) => cell.map(standing))),
        initialPads: rekey(initialPads),
        initialMine: rekey(initialMine),
        fromContent: fromContent?.map(standing),
        shapedIds: shapedIds.map(standing),
    };
};

// The rows with a turn's expected cards outlined and packed, or null where that
// would change a card outside the line they join. The cards may never be drawn.
// `finish` packs what the sync has pending, with the outlines or without.
const seatExpected = (
    rows: RowsState,
    guesses: Coming[],
    ctx: TidyContext,
    anchor: string | undefined,
    finish: (rows: RowsState, joined?: string[]) => RowsState,
): RowsState | null => {
    const { state, joined } = insertCards(rows, guesses.map(newGhost), ctx, anchor);
    const seated = finish(state, joined);
    const line = new Set(joined);
    const was = rectsOf(finish(rows), ctx.cols).rects;
    const now = rectsOf(seated, ctx.cols).rects;
    const stays = Object.entries(was).every(
        ([id, { col, row, w, h }]) =>
            line.has(id) ||
            (now[id].col === col && now[id].row === row && now[id].w === w && now[id].h === h),
    );

    return stays ? seated : null;
};

// Feeds the widgets on the canvas to the rows: replacements take their old
// card's place, cards gone leave, a card that names a standing placeholder
// takes its place, the first card of a turn that announced none takes its
// expected card's, a new save loads, the rest and new placeholders arrive,
// and placeholders that left `coming` leave. Arriving before the departed
// placeholders leave keeps a turn whose placeholder ids change in one
// update in its place, since the turn always has a member. The lines all this
// changed are packed once, at the end (packRows).
const sync = (prev: Board, args: SyncArgs): Board => {
    const { widgets, views, notes, turns, replacedIds, coming, anchors, cols, column, at } = args;
    const byId: Record<string, Widget> = Object.fromEntries(widgets.map((w) => [w.id, w]));
    const loading = args.initialLayout !== prev.opened;
    const {
        initialLayout,
        initialOrder,
        initialPads,
        initialMine,
        fromContent,
        shapedIds = [],
    }: Partial<SyncArgs> = loading ? standingSave(args, byId) : {};
    const viewOf = (widget: Widget) => viewIn(widget, views);
    const ghosts = { ...prev.ghosts };
    const ghostsLeaving = { ...prev.ghostsLeaving };
    const marks = { ...prev.marks };
    let { nextMark } = prev;
    let order = 0;
    let ghostsChanged = false;
    // Seats a new placeholder. One whose id is fading takes its element back.
    const stand = (key: string, ghost: Coming) => {
        marks[key] = { mark: marks[key]?.mark ?? nextMark++, order: order++ };
        ghosts[key] = ghost;
        delete ghostsLeaving[key];
        ghostsChanged = true;
    };
    // Whether a card came, went or was replaced, which ends the chance to undo.
    let cardsChanged = false;
    const packCols = column ? prev.cols || COLUMN_PACK_COLS : cols;
    const ctx = packContext({ widgets: byId, ghosts, turns, views, notes }, packCols);
    // The cards whose rows are packed at the end.
    const loose = new Set<string>();
    const loosen = (state: RowsState, id: string) => {
        const r = state.rows.findIndex((row) => row.some((cell) => cell.includes(id)));

        for (const each of followers(state.rows, r, ctx)) {
            loose.add(each);
        }
    };
    // Puts a card or placeholder in the place of the one standing at `from`. One
    // of the same kind keeps the width there, so its line stands. Another takes
    // its own start size, and its line is packed again.
    const takePlace = (from: string, card: NewCard, sameKind: boolean) => {
        const { w } = rows.size[from];

        if (loose.delete(from)) {
            loose.add(card.id);
        }

        if (sameKind && takesWidth(ctx, card.id, w)) {
            rows = rename(rows, from, card.id);

            if (isStretched(rows, ctx, card.id)) {
                loosen(rows, card.id);
            }
        } else {
            rows = rename(rows, from, card.id, card);
            loosen(rows, card.id);
        }
    };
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
            rows = insertCards(rows, [{ id: to, ...faded.size }], ctx).state;
            rows = faded.origin ? putAt(rows, to, faded.origin) : rows;
            loosen(rows, to);
            delete leaving[from];
        } else {
            continue;
        }

        z[to] = z[from] ?? nextZ++;
        replaced.add(to);
        cardsChanged = true;
    }

    // Cards gone leave before any line is packed, since packing reads every
    // card of a line.
    const gone = Object.keys(rows.size).filter((id) => !byId[id] && !ghosts[id]);

    if (gone.length) {
        const { rects } = rectsOf(rows, cols, { column });

        cardsChanged = true;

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

            loosen(rows, id);
            rows = remove(rows, id);
        }
    }

    // A card that names a placeholder of its turn standing in the rows takes
    // its place (takePlace). A card that redrew a card in that card's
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
    const landed: { id: string; key: string; ghost: Coming }[] = [];
    const redrawn: string[] = [];
    const stood = rectsOf(prev.rows, cols, { column }).rects;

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
                ghostsLeaving[key] = { ghost, under: null, rect: stood[key], at };
                loosen(rows, key);
                delete ghosts[key];
                rows = remove(rows, key);
                redrawn.push(widget.id);
                ghostsChanged = true;
            }

            continue;
        }

        takePlace(key, newCard(widget, views), kindOf(ghost.type) === widget.kind);
        landed.push({ id: widget.id, key, ghost });
        delete ghosts[key];
        ghostsChanged = true;
        cardsChanged = true;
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
                fromContent,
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
            cardsChanged = true;
            const loadedIds = Object.keys(loaded.size);

            rows = initialMine
                ? withMarks(rows, loadedIds, initialMine)
                : loadedIds
                      .filter((id) => shapedIds.includes(id) || initialPads?.[id])
                      .reduce(
                          (next, id) => claim(next, id, 'sized'),
                          claimSizedRows(rows, loadedIds, ctx, (id) => [
                              newCard(byId[id], views).w,
                              SPAN_DEFAULT[byId[id].kind].w,
                          ]),
                      );
        }
    }

    // A card the loaded save sized but did not place arrives at its saved size.
    const arriving: NewCard[] = widgets
        .filter((w) => !rows.size[w.id])
        .map((w) => {
            const saved = loading ? initialLayout?.[w.id] : undefined;

            return saved ? { id: w.id, w: saved.w, h: saved.h } : newCard(w, views);
        });

    cardsChanged ||= arriving.length > 0;

    // Placeholders that left `coming` keep their place for LAND_MS, in which
    // their cards may land, and then fade where they stood.
    const unlisted = Object.keys(ghosts).filter((key) => !listed.has(key));
    // Those whose place a new placeholder of their turn may take. One that was
    // announced and is missed already waits for its own card.
    const left = unlisted.filter(
        (key) => prev.missed[key] === undefined || ghosts[key].type === null,
    );
    const leave = (key: string) => {
        const ghost = ghosts[key];

        ghostsLeaving[key] = { ghost, under: null, rect: stood[key], at };
        delete ghosts[key];
        ghostsChanged = true;
    };

    // A new placeholder takes the place and the element of one of its turn
    // that departed in the same update, in order, so a guess that is
    // announced stays one object and the turn keeps its place. The others arrive after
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

        const heir = left.findIndex((old) => ghosts[old]?.turn === ghost.turn);

        if (heir >= 0) {
            const [old] = left.splice(heir, 1);

            const { type } = ghosts[old];

            // The element that drew the old one draws the new one.
            marks[key] = marks[old];
            delete marks[old];
            stand(key, ghost);

            // A placeholder of no kind keeps the size of the one it follows,
            // and its line stands. One of a known kind that follows it takes
            // its own size.
            if (ghost.type === null) {
                rows = rename(rows, old, key);
            } else {
                takePlace(
                    old,
                    newGhost(ghost),
                    type !== null && kindOf(type) === kindOf(ghost.type),
                );
            }

            delete ghosts[old];
            continue;
        }

        stand(key, ghost);
        arriving.push(newGhost(ghost));
    }

    // Read once the new placeholders have taken their places, so one that was
    // taken over is not also taken off.
    const departed = unlisted.filter(
        (key) => ghosts[key] && at - (prev.missed[key] ?? at) >= LAND_MS,
    );

    const anchorOf = (turn: number | undefined) =>
        turn === undefined ? undefined : standingAnchors(anchors, rows, replacedIds)[turn];

    // The new cards of one turn arrive together.
    for (const [turn, cards] of groupedBy(arriving, ({ id }) => ctx.turnOf(id) ?? id)) {
        const seated = insertCards(
            rows,
            cards,
            ctx,
            anchorOf(typeof turn === 'number' ? turn : undefined),
        );

        rows = seated.state;
        seated.joined.forEach((id) => loose.add(id));
    }

    for (const widget of widgets) {
        const size = rows.size[widget.id];

        if (!size) {
            continue;
        }

        const w = size.held ? size.w : widthIn(widget, viewOf(widget), size.w, !!notes[widget.id]);

        if (w !== size.w) {
            rows = setWidth(rows, widget.id, w);
            loosen(rows, widget.id);
        }

        z[widget.id] ??= nextZ++;
    }

    // The departed leave last, so a turn they shared with new placeholders or
    // cards always has a member. The lines are packed with them gone, every one
    // of them for a new view width.
    const widened = !column && !loading && prev.cols > 0 && prev.cols !== cols;
    const finish = (state: RowsState, joined: string[] = []): RowsState =>
        withoutGhosts(state, departed, ctx, widened ? null : new Set([...loose, ...joined]));

    // Expected cards left out when they came stay out, also once the cards
    // they would have changed have gone.
    const refused = new Set([...prev.refused].filter((key) => listed.has(key)));
    const fresh = guesses.filter((ghost) => !refused.has(keyOf(ghost)));

    for (const ghost of fresh) {
        ghosts[keyOf(ghost)] = ghost;
    }

    const turnsGuessed = [...groupedBy(fresh, (ghost) => ghost.turn)];
    const settled = turnsGuessed.reduce<RowsState | null>((seatedRows, [turn, group]) => {
        const seated = seatExpected(seatedRows ?? rows, group, ctx, anchorOf(turn), finish);

        for (const ghost of group) {
            const key = keyOf(ghost);

            if (seated) {
                stand(key, ghost);
            } else {
                delete ghosts[key];
                refused.add(key);
            }
        }

        return seated ?? seatedRows;
    }, null);

    rows = settled ?? finish(rows);
    departed.forEach(leave);

    const missed = Object.fromEntries(
        unlisted.filter((key) => ghosts[key]).map((key) => [key, prev.missed[key] ?? at]),
    );
    const sameMissed =
        Object.keys(missed).length === Object.keys(prev.missed).length &&
        Object.keys(missed).every((key) => missed[key] === prev.missed[key]);

    // A card is claimed where it stands on its placeholder's line, at least
    // partly in its place.
    const claimed: string[] = [];

    if (landed.length) {
        const { rects } = rectsOf(rows, cols, { column });

        for (const { id, key, ghost } of landed) {
            const from = stood[key];
            const to = rects[id];
            const stays =
                to.row === from.row && to.col < from.col + from.w && from.col < to.col + to.w;

            ghostsLeaving[key] = { ghost, under: stays ? id : null, rect: from, at };

            if (stays) {
                claimed.push(id);
            }
        }
    }

    const naming = widgets.filter(
        (widget) => placeholderOf(widget) && rows.size[widget.id] && !prev.rows.size[widget.id],
    );

    const sameRefused =
        refused.size === prev.refused.size && [...refused].every((key) => prev.refused.has(key));

    const sameWidgets =
        widgets.length === Object.keys(prev.widgets).length &&
        widgets.every((w) => prev.widgets[w.id] === w);
    const sameLeaving =
        Object.keys(leaving).length === Object.keys(prev.leaving).length &&
        Object.keys(leaving).every((id) => leaving[id] === prev.leaving[id]);

    if (
        rows === prev.rows &&
        packCols === prev.cols &&
        sameWidgets &&
        sameLeaving &&
        sameRefused &&
        sameMissed &&
        !ghostsChanged &&
        !loading
    ) {
        return prev;
    }

    return {
        rows,
        cols: packCols,
        widgets: byId,
        z,
        nextZ,
        leaving,
        marks,
        nextMark,
        ghosts: ghostsChanged ? ghosts : prev.ghosts,
        missed: sameMissed ? prev.missed : missed,
        refused: sameRefused ? prev.refused : refused,
        ghostsLeaving: ghostsChanged ? ghostsLeaving : prev.ghostsLeaving,
        claimed: claimed.length ? new Set(claimed) : NONE_CLAIMED,
        redrawn: redrawn.length ? new Set(redrawn) : NONE_CLAIMED,
        landing: naming.length
            ? { ...prev.landing, ...Object.fromEntries(naming.map(({ id }) => [id, at])) }
            : prev.landing,
        opened: args.initialLayout,
        undo: cardsChanged || widened ? undefined : prev.undo,
        changes: prev.changes + Number(cardsChanged),
    };
};

/**
 * Where every card sits, as a thin adapter over the Rows engine (`rows.ts`).
 * It feeds the engine the widgets as they stream in, a loaded save, each
 * card's fit, removals and replacements, has the lines they change packed
 * (`rowsTidy.ts`), and derives every card's rect at the committed view width. A
 * card taken off the canvas leaves the rows at once and fades at its last rect,
 * under its neighbours.
 */
export const useSlots = ({
    widgets,
    views,
    notes,
    turns,
    initialLayout,
    initialOrder,
    initialPads,
    initialMine,
    fromContent,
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
    // Read when a save loads, since the shapes change with every measurement.
    const latestShapes = useRef(shapes);

    useEffect(() => {
        latestShapes.current = shapes;
    }, [shapes]);

    // rAF-wrapped by the house convention.
    useEffect(() => {
        if (!viewCols) {
            return undefined;
        }

        const timers: number[] = [];
        // Stamped before the timer that prunes is set, so it prunes every card
        // this sync takes off.
        const run = (at: number) =>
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
                    initialMine,
                    fromContent,
                    shapedIds: Object.values(latestShapes.current).flatMap(Object.keys),
                    cols: viewCols,
                    // The cards this sync takes off the board are still
                    // drawn as they stood.
                    column:
                        column &&
                        fillsIn(
                            {
                                ...prev,
                                widgets: {
                                    ...prev.widgets,
                                    ...Object.fromEntries(widgets.map((w) => [w.id, w])),
                                },
                            },
                            viewCols,
                        ),
                    at,
                }),
            );
        // Prunes whatever finished fading, cards and placeholders, and does
        // nothing when none left.
        const prune = () => {
            const timer = window.setTimeout(() => {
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

            timers.push(timer);
        };
        const frame = requestAnimationFrame(() => {
            run(performance.now());
            prune();
            // Takes off the placeholders whose cards did not come.
            timers.push(
                window.setTimeout(() => {
                    run(performance.now());
                    prune();
                }, LAND_MS),
            );
        });

        return () => {
            cancelAnimationFrame(frame);
            timers.forEach((timer) => window.clearTimeout(timer));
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
        initialMine,
        fromContent,
        replacedIds,
        coming,
        anchors,
    ]);

    // Ends each landing WIPE_MS after the commit that drew its card, since the
    // wipe starts there, however long the render took.
    const landingDrawn = useRef<ReadonlyMap<string, number>>(new Map());

    useEffect(() => {
        const drawn = new Map(
            Object.keys(board.landing).map((id) => [
                id,
                landingDrawn.current.get(id) ?? performance.now(),
            ]),
        );

        landingDrawn.current = drawn;

        if (drawn.size === 0) {
            return undefined;
        }

        const timer = window.setTimeout(
            () => {
                const now = performance.now();

                setBoard((prev) => ({
                    ...prev,
                    landing: Object.fromEntries(
                        Object.entries(prev.landing).filter(
                            ([id]) => now - (drawn.get(id) ?? now) < WIPE_MS,
                        ),
                    ),
                }));
            },
            Math.min(...drawn.values()) + WIPE_MS - performance.now(),
        );

        return () => window.clearTimeout(timer);
    }, [board.landing]);

    const drawnColumn = useMemo<Column>(
        () =>
            column &&
            fillsIn({ widgets: board.widgets, ghosts: board.ghosts, rows: board.rows }, viewCols),
        [column, board.widgets, board.ghosts, board.rows, viewCols],
    );
    // The rows are drawn at the width they are packed for, so a new view width
    // moves the cards once.
    const cols = column ? viewCols : viewCols && board.cols;
    const { rects, height } = useMemo(
        () =>
            cols ? rectsOf(board.rows, cols, { column: drawnColumn }) : { rects: {}, height: 0 },
        [board.rows, cols, drawnColumn],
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
                    guess: ghost.guess ?? null,
                    expected: !!ghost.expected,
                    sought: !!ghost.sought,
                    leaving: false,
                    taken: false,
                    ...board.marks[key],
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
                guess: ghost.guess ?? null,
                expected: !!ghost.expected,
                sought: !!ghost.sought,
                leaving: true,
                taken: !!card,
                ...board.marks[key],
            });
        }

        // One order for as long as an element is drawn, since moving it in
        // the page would restart its transitions.
        return drawn.toSorted((a, b) => a.mark - b.mark);
    }, [rects, board.ghosts, board.ghostsLeaving, board.marks]);

    const contextOf = useCallback(
        (from: Board) =>
            packContext(
                { widgets: from.widgets, ghosts: from.ghosts, turns, views, notes },
                from.cols,
            ),
        [turns, views, notes],
    );

    // A save is written from the rows with the placeholders taken out and their
    // lines packed as without them, so it has no holes. While placeholders
    // stand it is written only when the cards themselves change, and a save
    // equal to the last one is not sent again when the last of them leaves, so
    // an outline arriving, moving or leaving writes nothing.
    const sent = useRef<{
        json: string;
        rows: RowsState;
        ghosts: boolean;
        changes: number;
    } | null>(null);

    useEffect(() => {
        if (!onLayoutChange || !cols) {
            return;
        }

        const keys = Object.keys(board.ghosts);
        const standing = keys.length > 0;

        if (standing && sent.current?.changes === board.changes) {
            sent.current.ghosts = true;

            return;
        }

        const saved = saveOf(withoutGhosts(board.rows, keys, contextOf(board)), cols);
        const json = JSON.stringify(saved);
        const last = sent.current;
        const repeat = last?.json === json && (standing || last.ghosts || last.rows === board.rows);

        sent.current = { json, rows: board.rows, ghosts: standing, changes: board.changes };

        if (!repeat) {
            onLayoutChange(saved);
        }
    }, [board, cols, contextOf, onLayoutChange]);

    // The rows as a reader's move or resize leaves them. It makes the card's
    // line the reader's, and a move packs the lines it broke at once. A resize
    // packs them when it ends (`settle`).
    const changedBy = useCallback(
        (from: Board, change: (rows: RowsState) => RowsState): RowsState => {
            const changed = change(from.rows);

            if (changed === from.rows) {
                return changed;
            }

            const moved = changed.rows !== from.rows.rows;
            const rows = releaseRows(
                moved
                    ? changed
                    : Object.keys(changed.size)
                          .filter((id) => changed.size[id] !== from.rows.size[id])
                          .reduce((state, id) => claim(state, id, 'sized'), changed),
            );

            return column ? rows : (moved ? settleRows : giveWay)(rows, contextOf(from), from.rows);
        },
        [column, contextOf],
    );

    // A reader's move or resize ends the chance to undo the last press.
    const update = useCallback(
        (change: (rows: RowsState) => RowsState) =>
            setBoard((prev) => {
                const rows = changedBy(prev, change);

                return rows === prev.rows
                    ? prev
                    : { ...prev, rows, undo: undefined, changes: prev.changes + 1 };
            }),
        [changedBy],
    );

    // Every rect, and the height of the sheet, as `update` with this change
    // would leave them.
    const preview = useCallback(
        (change: (rows: RowsState) => RowsState) =>
            rectsOf(changedBy(board, change), cols, { column: drawnColumn }),
        [board, changedBy, cols, drawnColumn],
    );

    const settle = useCallback(
        () =>
            setBoard((prev) =>
                column ? prev : withRows(prev, settleRows(prev.rows, contextOf(prev))),
            ),
        [column, contextOf],
    );

    const fitCard = useCallback(
        (id: string, report: FitReport) =>
            setBoard((prev) => withRows(prev, fit(prev.rows, id, report))),
        [],
    );

    const levelled = useMemo(
        () => (column ? board.rows : levelRows(board.rows, measuredRows(board.rows))),
        [board.rows, column],
    );

    // Levels each packed line once every card of it has measured itself at its
    // width. It runs only on the rows the cards were last drawn from. A card
    // answers a changed `ask` value only, so a report queued in the same commit
    // must not clear an ask this then sets to the same number. When other
    // changes are queued it waits for their commit.
    useEffect(() => {
        const shown = board.rows;

        if (levelled === shown) {
            return undefined;
        }

        const frame = requestAnimationFrame(() =>
            setBoard((prev) => (prev.rows === shown ? { ...prev, rows: levelled } : prev)),
        );

        return () => cancelAnimationFrame(frame);
    }, [board.rows, levelled]);

    // Whether the rows are at rest at the view's width: packed for it, every
    // card measured at the width it is drawn at, and the lines levelled.
    const settled = useMemo(
        () =>
            cols > 0 &&
            cols === viewCols &&
            levelled === board.rows &&
            Object.entries(rects).every(
                ([id, { w }]) => !board.widgets[id] || measuredAt(board.rows, id, w),
            ),
        [cols, viewCols, levelled, board.rows, board.widgets, rects],
    );

    // Tidy canvas packs the whole board, the reader's lines too. The lines are
    // levelled once their cards have measured themselves.
    const tidy = (): BoardChange => {
        if (!viewCols) {
            return 'unchanged';
        }

        const pack = (from: Board) => tidyWidths(from.rows, contextOf(from));
        const packed = pack(board);
        const change =
            !sameLayout(packed, board.rows) || levelRows(packed, measuredRows(packed)) !== packed;

        setBoard((prev) => {
            const rows = prev === board ? packed : pack(prev);

            return change
                ? { ...prev, rows, undo: { rows: prev.rows, shapes }, changes: prev.changes + 1 }
                : withRows(prev, rows);
        });

        return change ? 'changed' : 'unchanged';
    };

    // A group whose turn has placeholders standing does not gather, since
    // its later cards would land apart from it.
    const canGather = (ids: string[]) => {
        const running = new Set(Object.values(board.ghosts).map((ghost) => ghost.turn));

        return (
            !!viewCols && !ids.some((id) => running.has(turns[id])) && !together(board.rows, ids)
        );
    };

    const gatherCards = (ids: string[]): BoardChange => {
        if (!canGather(ids)) {
            return 'unchanged';
        }

        setBoard((prev) => {
            if (together(prev.rows, ids)) {
                return prev;
            }

            const rows = gather(prev.rows, ids, contextOf(prev));

            return {
                ...prev,
                rows,
                undo: { rows: prev.rows, shapes },
                changes: prev.changes + 1,
            };
        });

        return 'changed';
    };

    // Puts back the rows, widths, pads, asks and shapes from before the last
    // press, in one commit. Each card keeps its present measurement
    // (restoreChoices). A placeholder standing at the press goes back to its
    // place then, and those that arrived since land again as cards of their
    // turn. Expected cards' outlines that arrived since and would change a card
    // outside the line they join are left out, as in sync.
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

            const ctx = contextOf(prev);
            const standing = standingAnchors(anchors, restored, replacedIds ?? {});
            const ghosts = { ...prev.ghosts };
            const refused = new Set(prev.refused);
            const group = (expected: boolean) =>
                groupedBy(
                    since.map((id) => ghosts[id]).filter((ghost) => !!ghost.expected === expected),
                    (ghost) => ghost.turn,
                );
            let rows = restored;

            for (const [turn, landing] of group(false)) {
                const put = insertCards(rows, landing.map(newGhost), ctx, standing[turn]);

                rows = packRows(put.state, ctx, new Set(put.joined));
            }

            for (const [turn, guesses] of group(true)) {
                const seated = seatExpected(rows, guesses, ctx, standing[turn], (state, joined) =>
                    joined ? packRows(state, ctx, new Set(joined)) : state,
                );

                rows = seated ?? rows;

                for (const id of seated ? [] : guesses.map(keyOf)) {
                    delete ghosts[id];
                    refused.add(id);
                }
            }

            return {
                ...prev,
                rows,
                ghosts,
                refused,
                undo: undefined,
                changes: prev.changes + 1,
            };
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

    // A reader's change to a card's size from inside the card, such as the rows
    // a table shows. It marks the card and ends the chance to undo, as `update`
    // does.
    const claimSize = useCallback(
        (id: string) =>
            setBoard((prev) =>
                prev.rows.size[id]
                    ? {
                          ...prev,
                          rows: releaseRows(claim(prev.rows, id, 'sized')),
                          undo: undefined,
                          changes: prev.changes + 1,
                      }
                    : prev,
            ),
        [],
    );

    return {
        slots,
        ghosts,
        claimed: board.claimed,
        redrawn: board.redrawn,
        // The cards whose wipe is running, or about to end.
        landing: board.landing,
        rows: board.rows,
        height,
        settled,
        drawnColumn,
        canUndo: !!board.undo,
        fitCard,
        update,
        preview,
        settle,
        claimSize,
        raise,
        actions: { tidy, undo, gather: gatherCards, canGather },
    };
};
