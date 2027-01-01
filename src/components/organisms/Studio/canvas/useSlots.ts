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

export type BoardChange = 'changed' | 'unchanged';

const COLUMN_PACK_COLS = 46;

type UseSlotsArgs = {
    widgets: Widget[];
    views: Record<string, CardView>;
    // By widget id. A noted card is never a sparkline, so a note added to one widens it to its
    // readable minimum.
    notes: Record<string, string>;
    turns: Record<string, number>;
    // A restored conversation's saved board, read once when it changes. The cards take their saved
    // places by `initialOrder` when the save has one and by the rects otherwise.
    initialLayout?: CardLayout;
    initialOrder?: string[][][];
    initialPads?: Record<string, number>;
    // The cards the reader moved or resized. A save without them has them read from the widths
    // (claimSizedRows), and from its heights and row counts (`shapes`, `initialPads`), which each
    // count as the reader's.
    initialMine?: ReaderMarks;
    fromContent?: readonly string[];
    viewCols: number;
    // Draws every card on a line by itself (oneColumn), the Prompt layout on a phone, with key
    // numbers and notes as wide as the column. The rows and the save are unchanged.
    column?: boolean;
    onLayoutChange?: (saved: SavedBoard) => void;
    replacedIds?: Record<string, string>;
    shapes: CardShapes;
    onShapesRestore?: (shapes: CardShapes) => void;
    // The cards a running turn has announced. Each stands in the rows as a card of its turn until
    // the card that names it lands in its place. Expected ones stand only where they change no card
    // outside the line they join, decided once, when they come.
    coming?: readonly Coming[];
    // The card each turn was asked about, by turn. A turn with no card or placeholder on the board
    // goes to the row of that card, or of the card that replaced it, while it stands.
    anchors?: Readonly<Record<number, string>>;
};

/**
 * A placeholder as the board draws it. `key` is its id in the rows, `guess` the kind a planned one
 * was first expected to be. `expected` marks an outline of a card the answer may never draw, and
 * `sought` whether its turn looks for data. `taken` marks one that fades under the card that took
 * its place. `mark` names the element that draws it, which a placeholder that takes another's place
 * keeps, and `order` its place in its batch.
 */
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

// The rows id a placeholder stands under. No card id starts with `coming:`. Placeholder ids repeat
// from one turn to the next, so the key includes the turn, and a card can name only a placeholder
// of its turn.
const ghostKey = (turn: number, id: string) => `coming:${turn}:${id}`;
const keyOf = (ghost: Coming) => ghostKey(ghost.turn, ghost.id);

const ghostSmall = (ghost: Coming | undefined) => !!ghost && kindOf(ghost.type) === 'key_number';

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

type GhostLeaving = { ghost: Coming; under: string | null; rect: Rect; at: number };

// A card taken off the board, drawn at its last rect while it fades. Its place and size are kept
// for a replacement that arrives after it left.
type Leaving = {
    slot: Slot;
    origin: DropTarget | null;
    size: { w: number; h: number };
    at: number;
};

type Board = {
    rows: RowsState;
    cols: number;
    widgets: Record<string, Widget>;
    z: Record<string, number>;
    nextZ: number;
    changes: number;
    leaving: Record<string, Leaving>;
    marks: Record<string, { mark: number; order: number }>;
    nextMark: number;
    // The placeholders in the rows, by ghostKey. The rows engine treats them as cards with no
    // widget.
    ghosts: Record<string, Coming>;
    missed: Readonly<Record<string, number>>;
    refused: ReadonlySet<string>;
    ghostsLeaving: Record<string, GhostLeaving>;
    claimed: ReadonlySet<string>;
    redrawn: ReadonlySet<string>;
    landing: Readonly<Record<string, number>>;
    opened?: CardLayout;
    // The board before the last Tidy or Gather press. A reader's move or resize, a change to a card
    // and a new view width clear it. A placeholder arriving, moving or leaving keeps it.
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

const groupedBy = <T, K>(items: T[], keyFor: (item: T) => K): Map<K, T[]> => {
    const groups = new Map<K, T[]>();

    for (const item of items) {
        const key = keyFor(item);

        groups.set(key, [...(groups.get(key) ?? []), item]);
    }

    return groups;
};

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
        shapedIds: readonly string[];
        cols: number;
        column: Column;
        at: number;
    };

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

// The loading save with each saved card id followed to the card standing for it on the board, so a
// replacement that reached the canvas before the save loaded takes its predecessor's place.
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

// The rows with a turn's expected cards outlined and packed, or null where that would change a card
// outside the line they join, since the cards may never be drawn. `finish` packs what the sync has
// pending, with the outlines or without.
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

// Feeds the widgets on the canvas to the rows. New cards and placeholders arrive before the
// departed placeholders leave, so a turn whose placeholder ids change in one update always has a
// member and keeps its place. The lines all this changed are packed once, at the end.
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
    const stand = (key: string, ghost: Coming) => {
        marks[key] = { mark: marks[key]?.mark ?? nextMark++, order: order++ };
        ghosts[key] = ghost;
        delete ghostsLeaving[key];
        ghostsChanged = true;
    };
    let cardsChanged = false;
    const packCols = column ? prev.cols || COLUMN_PACK_COLS : cols;
    const ctx = packContext({ widgets: byId, ghosts, turns, views, notes }, packCols);
    const loose = new Set<string>();
    const loosen = (state: RowsState, id: string) => {
        const r = state.rows.findIndex((row) => row.some((cell) => cell.includes(id)));

        for (const each of followers(state.rows, r, ctx)) {
            loose.add(each);
        }
    };
    // Puts a card or placeholder in the place of the one standing at `from`. One of the same kind
    // keeps the width there, so its line stands. Another takes its start size, and its line is
    // packed again.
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

    // Cards gone leave before any line is packed, since packing reads every card of a line.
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

    // A card that names a standing placeholder of its turn takes its place. One that redrew a card
    // in that card's place leaves the placeholder where it stood. One that names none the board has
    // takes the place of its turn's expected card, or else arrives as any card does. A card is
    // claimed only at the placeholder's corner. Placed elsewhere, it arrives as a new card and the
    // placeholder fades.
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

            // A card saved at a width it does not read at keeps it, so the board opens as it was
            // left.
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

    const arriving: NewCard[] = widgets
        .filter((w) => !rows.size[w.id])
        .map((w) => {
            const saved = loading ? initialLayout?.[w.id] : undefined;

            return saved ? { id: w.id, w: saved.w, h: saved.h } : newCard(w, views);
        });

    cardsChanged ||= arriving.length > 0;

    // Placeholders that left `coming` keep their place for LAND_MS, in which their cards may land.
    const unlisted = Object.keys(ghosts).filter((key) => !listed.has(key));
    const left = unlisted.filter(
        (key) => prev.missed[key] === undefined || ghosts[key].type === null,
    );
    const leave = (key: string) => {
        const ghost = ghosts[key];

        ghostsLeaving[key] = { ghost, under: null, rect: stood[key], at };
        delete ghosts[key];
        ghostsChanged = true;
    };

    // A new placeholder takes the place and the element of one of its turn that departed in the
    // same update, in order, so a guess that is announced stays one object. One whose card is on
    // the canvas already is not drawn again.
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

            marks[key] = marks[old];
            delete marks[old];
            stand(key, ghost);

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

    const departed = unlisted.filter(
        (key) => ghosts[key] && at - (prev.missed[key] ?? at) >= LAND_MS,
    );

    const anchorOf = (turn: number | undefined) =>
        turn === undefined ? undefined : standingAnchors(anchors, rows, replacedIds)[turn];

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

    // The departed leave last, so a turn they shared with new placeholders or cards always has a
    // member. A new view width packs every line.
    const widened = !column && !loading && prev.cols > 0 && prev.cols !== cols;
    const finish = (state: RowsState, joined: string[] = []): RowsState =>
        withoutGhosts(state, departed, ctx, widened ? null : new Set([...loose, ...joined]));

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
 * Where every card sits: an adapter over the Rows engine (`rows.ts`) and the packer
 * (`rowsTidy.ts`). A card taken off the canvas leaves the rows at once and fades at its last rect,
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
    const latestShapes = useRef(shapes);

    useEffect(() => {
        latestShapes.current = shapes;
    }, [shapes]);

    useEffect(() => {
        if (!viewCols) {
            return undefined;
        }

        const timers: number[] = [];
        // Stamped before the timer that prunes is set, so it prunes every card this sync takes off.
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

    // Ends each landing WIPE_MS after the commit that drew its card, since the wipe starts there,
    // however long the render took.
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
    // The rows are drawn at the width they are packed for, so a new view width moves the cards
    // once.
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

        // One order for as long as an element is drawn, since moving it in the page would restart
        // its transitions.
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

    // A save is written from the rows with the placeholders taken out and their lines packed as
    // without them, so it has no holes. An outline arriving, moving or leaving writes nothing.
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

    // Levels each packed line once every card of it has measured itself. It runs only on the rows
    // the cards were last drawn from: a card answers a changed `ask` value only, so a report queued
    // in the same commit must not clear an ask this then sets to the same number.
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

    // Whether the rows are at rest at the view's width: packed for it, every card measured at the
    // width it is drawn at, and the lines levelled.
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

    // A group whose turn has placeholders standing does not gather, since its later cards would
    // land apart from it.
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

    // Puts back the board from before the last press, in one commit. Each card keeps its present
    // measurement (restoreChoices). Placeholders that arrived since land again as cards of their
    // turn, and expected outlines are seated by the same rule as in `sync`.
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

    const raise = useCallback(
        (id: string) =>
            setBoard((prev) =>
                prev.z[id] === undefined
                    ? prev
                    : { ...prev, z: { ...prev.z, [id]: prev.nextZ }, nextZ: prev.nextZ + 1 },
            ),
        [],
    );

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
