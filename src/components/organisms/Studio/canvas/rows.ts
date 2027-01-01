// Relative .ts imports, so the node test runner loads this module as it is.
import type { FitReport } from './cards/types.ts';
import { clamp, GAP, type Rect } from './layout.ts';

import type { ReaderMarks } from '../../../../lib/chat/history.ts';

/**
 * The Rows layout of the whiteboard. A row is a list of cells, left to right, and a cell is a stack
 * of card ids, top to bottom. Positions are derived for a view width, so every width reads the same
 * state: a row wider than the view wraps. No React and no DOM.
 */

export type CardSize = {
    w: number; // the card's own width
    h: number; // its last settled fit at `w`
    pad?: number; // rows a content card is held over its need
    ask?: number; // a height a shape card has been asked to take, open until answered
    // A loaded height, kept until the card's first settled fit. Until then `pad` is the loaded pad.
    saved?: number;
    // A key number from a save without pads takes its pad from `saved` at the first settled fit.
    padFromSaved?: boolean;
    // At its first settled fit the card takes the height its content needs, with its pad, in place
    // of `saved`.
    fromContent?: boolean;
    flex?: FitReport['flex'];
    shaped?: boolean;
    held?: boolean;
    fitAt?: number;
    packed?: boolean;
    hold?: number;
    level?: number;
    // The reader moved or resized the card, which makes its line the reader's, and the packer
    // leaves it as it is.
    mine?: 'moved' | 'sized';
    tidied?: boolean;
    gave?: number;
};

export type RowsState = {
    rows: string[][][];
    size: Record<string, CardSize>;
    // The last report at a width other than `w`, kept whole so the card can take it when it takes
    // that width. It is display state, absent from the save.
    drawn: Record<string, FitReport>;
};

type Point = { col: number; row: number };

export type DropTarget =
    | { type: 'row'; index: number }
    | { type: 'cell'; row: number; index: number }
    | { type: 'stack'; row: number; cell: number; index: number };

type LoadingCard = { id: string; small: boolean };

export type LoadedPads = {
    pads?: Record<string, number>;
    keyNumber: (id: string) => boolean;
    fromContent?: readonly string[];
};

const NO_PADS: LoadedPads = { keyNumber: () => false };

export type { FitReport };

const BAND = 1; // how far the new-row zone at a row boundary reaches into each row
const DEEP = 0.75; // how far inside another zone the pointer goes before the target changes
const STACK_FROM = 0.6; // the lower 40% of a card stacks under it
const STACK_WIDTH = 1.5; // a dragged card wider than 1.5 times a cell does not stack there

export const emptyRows = (): RowsState => ({ rows: [], size: {}, drawn: {} });

const cloneState = (state: RowsState): RowsState => ({
    rows: cloneRows(state.rows),
    size: { ...state.size },
    drawn: { ...state.drawn },
});

const cloneRows = (rows: string[][][]) => rows.map((row) => row.map((cell) => [...cell]));

const ownHeight = (size: CardSize): number => {
    if (size.ask === undefined) return size.h;
    return size.flex ? clamp(size.ask, size.flex.min, size.flex.max) : size.ask;
};

const leastHeight = (size: CardSize): number => {
    if (size.fitAt !== size.w) return 0;
    if (!size.shaped || !size.flex) return size.h - (size.pad ?? 0);
    return Math.max(size.flex.min, size.flex.tidyMin ?? 0);
};

export const shownHeight = (size: CardSize): number =>
    size.hold === undefined
        ? Math.max(size.level ?? 0, ownHeight(size))
        : Math.max(size.hold, leastHeight(size));

export const readingOrder = (rows: string[][][]): string[] => rows.flat(2);

type Location = { r: number; c: number; k: number };

const locate = (rows: string[][][], id: string): Location | null => {
    for (let r = 0; r < rows.length; r++) {
        for (let c = 0; c < rows[r].length; c++) {
            const k = rows[r][c].indexOf(id);
            if (k >= 0) return { r, c, k };
        }
    }
    return null;
};

const detach = (rows: string[][][], id: string) => {
    const loc = locate(rows, id);
    if (!loc) return { rows, origin: null };
    const out = cloneRows(rows);
    const { r, c, k } = loc;
    const row = out[r];
    row[c].splice(k, 1);
    let origin: DropTarget;
    if (row[c].length) {
        origin = { type: 'stack', row: r, cell: c, index: k };
    } else {
        row.splice(c, 1);
        if (row.length) {
            origin = { type: 'cell', row: r, index: c };
        } else {
            out.splice(r, 1);
            origin = { type: 'row', index: r };
        }
    }
    return { rows: out, origin };
};

const insertAt = (rows: string[][][], id: string, target: DropTarget): string[][][] => {
    const out = cloneRows(rows);
    const row = target.type === 'row' ? undefined : out[target.row];
    if (target.type === 'cell' && row && target.index <= row.length) {
        row.splice(target.index, 0, [id]);
    } else if (target.type === 'stack' && row?.[target.cell]) {
        row[target.cell].splice(target.index, 0, id);
    } else if (target.type === 'row' && target.index <= out.length) {
        out.splice(target.index, 0, [[id]]);
    } else {
        out.push([[id]]);
    }
    return out;
};

const withRows = (state: RowsState, rows: string[][][]): RowsState => ({ ...state, rows });

const loadedSize = (
    id: string,
    { w, h }: { w: number; h: number },
    { pads, keyNumber, fromContent }: LoadedPads,
): CardSize => {
    const size: CardSize = { w, h, saved: h };
    if (!pads) {
        if (keyNumber(id)) size.padFromSaved = true;
    } else if (pads[id]) {
        size.pad = pads[id];
    }
    if (fromContent?.includes(id)) size.fromContent = true;
    return size;
};

/**
 * Rebuilds saved rows. Ids in the order that are not in `ids` or have no size are dropped, and ids
 * it lacks are left for the caller to `arrive`.
 */
export const rowsFromOrder = (
    ids: string[],
    order: string[][][],
    sizes: Record<string, { w: number; h: number }>,
    loaded: LoadedPads = NO_PADS,
): RowsState => {
    const wanted = new Set(ids.filter((id) => sizes[id]));
    const size: Record<string, CardSize> = {};
    const rows: string[][][] = [];
    for (const savedRow of order) {
        const row: string[][] = [];
        for (const savedCell of savedRow) {
            const cell: string[] = [];
            for (const id of savedCell) {
                if (!wanted.has(id) || size[id]) continue;
                size[id] = loadedSize(id, sizes[id], loaded);
                cell.push(id);
            }
            if (cell.length) row.push(cell);
        }
        if (row.length) rows.push(row);
    }
    return { rows, size, drawn: {} };
};

type Placed = Rect & { id: string; small: boolean };

const overlapRows = (a: Rect, b: Rect) =>
    Math.min(a.row + a.h, b.row + b.h) - Math.max(a.row, b.row);
const overlapCols = (a: Rect, b: Rect) => a.col < b.col + b.w && b.col < a.col + a.w;

/**
 * Reads a board saved as free rects into rows, keeping the reader's order and side-by-side
 * neighbours. Cards without a rect are left for the caller to `arrive`.
 */
export const rowsFromRects = (
    cards: LoadingCard[],
    rects: Record<string, Rect>,
    loaded: LoadedPads = NO_PADS,
): RowsState => {
    const items: Placed[] = cards
        .filter((card) => rects[card.id])
        .map((card) => ({ ...rects[card.id], id: card.id, small: card.small }))
        .toSorted((p, q) => p.row - q.row || p.col - q.col);

    // Small cards one under the other count as one stack when a card beside them runs alongside
    // both, so a card beside the stack and lower than its first card joins the stack's row.
    const spans = new Map<string, { row: number; h: number }>();
    for (const item of items) {
        const above = items.find((o) => {
            const below = item.row - (o.row + o.h);
            const under = overlapCols(o, item) && below >= 0 && below <= GAP + 1;
            return (
                item.small &&
                o.small &&
                under &&
                items.some(
                    (t) =>
                        !overlapCols(t, item) && overlapRows(t, o) > 0 && overlapRows(t, item) > 0,
                )
            );
        });
        const span = (above && spans.get(above.id)) ?? { row: item.row, h: item.h };
        span.h = Math.max(span.row + span.h, item.row + item.h) - span.row;
        spans.set(item.id, span);
    }
    const spanOf = (item: Placed): Rect => ({ ...item, ...spans.get(item.id) });

    // A card joins a row when it stacks under a small card of it or overlaps any of its cards by
    // half the shorter. Every row so far is tested, so the sort order of two side-by-side cards
    // does not split them. A card that qualifies for several rows merges them.
    type Group = { members: Placed[]; bottom: number };
    const joins = (group: Group, item: Placed) =>
        group.members.some((o) => {
            if (overlapRows(o, item) >= Math.min(o.h, item.h) / 2) return true;
            const [so, si] = [spanOf(o), spanOf(item)];
            if (overlapRows(so, si) >= Math.min(so.h, si.h) / 2) return true;
            const below = item.row - (o.row + o.h);
            const under = overlapCols(o, item) && below >= 0 && below <= GAP + 1;
            return item.small && o.small && under && item.row < group.bottom;
        });
    let groups: Group[] = [];
    for (const item of items) {
        const hits = groups.filter((group) => joins(group, item));
        const [first, ...rest] = hits;
        if (!first) {
            groups.push({ members: [item], bottom: item.row + item.h });
            continue;
        }
        for (const group of rest) {
            first.members.push(...group.members);
            first.bottom = Math.max(first.bottom, group.bottom);
        }
        first.members.push(item);
        first.bottom = Math.max(first.bottom, item.row + item.h);
        groups = groups.filter((group) => !rest.includes(group));
    }

    const rows = groups.map(({ members }) => {
        const cells: { end: number; items: Placed[] }[] = [];
        for (const item of members.toSorted((p, q) => p.col - q.col || p.row - q.row)) {
            const cell = cells.at(-1);
            const beside = cell?.items.some(
                (o) => overlapRows(o, item) >= Math.min(o.h, item.h) / 2,
            );
            if (cell && item.col < cell.end && !beside) {
                cell.items.push(item);
                cell.end = Math.max(cell.end, item.col + item.w);
            } else {
                cells.push({ end: item.col + item.w, items: [item] });
            }
        }
        return cells.map((cell) => cell.items.toSorted((p, q) => p.row - q.row).map((i) => i.id));
    });

    const size = Object.fromEntries(
        items.map((item) => [item.id, loadedSize(item.id, item, loaded)]),
    );
    return { rows, size, drawn: {} };
};

const LINE_KEYS = ['packed', 'hold', 'level', 'mine', 'gave'] as const;

const lineState = (size: CardSize): Pick<CardSize, (typeof LINE_KEYS)[number]> =>
    Object.fromEntries(
        LINE_KEYS.filter((key) => size[key] !== undefined).map((key) => [key, size[key]]),
    );

export const withoutLine = (size: CardSize): CardSize => {
    const next = { ...size };
    for (const key of LINE_KEYS) delete next[key];
    return next;
};

const sameSize = (a: CardSize, b: CardSize) =>
    a.w === b.w &&
    a.h === b.h &&
    a.pad === b.pad &&
    a.ask === b.ask &&
    a.saved === b.saved &&
    a.padFromSaved === b.padFromSaved &&
    a.fromContent === b.fromContent &&
    a.shaped === b.shaped &&
    a.held === b.held &&
    a.fitAt === b.fitAt &&
    a.packed === b.packed &&
    a.hold === b.hold &&
    a.level === b.level &&
    a.mine === b.mine &&
    a.tidied === b.tidied &&
    a.gave === b.gave &&
    a.flex?.min === b.flex?.min &&
    a.flex?.max === b.flex?.max &&
    a.flex?.ideal === b.flex?.ideal &&
    a.flex?.tidyMin === b.flex?.tidyMin;

export const withSize = (state: RowsState, id: string, size: CardSize): RowsState =>
    sameSize(state.size[id], size) ? state : { ...state, size: { ...state.size, [id]: size } };

const sameReport = (a: FitReport | undefined, b: FitReport) =>
    a !== undefined &&
    a.rows === b.rows &&
    a.width === b.width &&
    a.settled === b.settled &&
    a.shaped === b.shaped &&
    a.asked === b.asked &&
    a.flex.min === b.flex.min &&
    a.flex.max === b.flex.max &&
    a.flex.ideal === b.flex.ideal &&
    a.flex.tidyMin === b.flex.tidyMin;

export const shapedAt = (state: RowsState, id: string, w: number): boolean => {
    const report = state.drawn[id];
    return (report?.width === w ? report : state.size[id])?.shaped === true;
};

export const measuredAt = (state: RowsState, id: string, w: number): boolean => {
    const size = state.size[id];
    const report = state.drawn[id];
    return size?.w === w ? size.fitAt === w : report?.width === w && report.settled;
};

const withoutDrawn = (state: RowsState, id: string): RowsState => {
    if (!(id in state.drawn)) return state;
    const drawn = { ...state.drawn };
    delete drawn[id];
    return { ...state, drawn };
};

/**
 * Takes a card's measurement. A report at a width other than `size.w` is display only, kept in
 * `drawn`. A shape card's open ask closes on the first settled report that echoes it. A content
 * card takes the reported height plus its pad, within `flex.max`.
 *
 * The first settled report ends a loaded height. One past the card's band was its line's, and stays
 * as `level` unless `fromContent` is set. An ask a packed card answers at another height also
 * becomes `level`, and is not asked again.
 */
export const fit = (state: RowsState, id: string, report: FitReport): RowsState => {
    const size = state.size[id];
    if (!size) return state;
    if (report.width !== size.w) {
        if (sameReport(state.drawn[id], report)) return state;
        return { ...state, drawn: { ...state.drawn, [id]: report } };
    }
    const base = withoutDrawn(state, id);

    const { rows, settled, shaped, flex } = report;
    const holdsSaved = size.saved !== undefined && !settled;
    const next: CardSize = { w: size.w, h: size.h, flex, shaped, ...lineState(size) };
    const stands = size.fromContent ? size.pad && rows + size.pad : size.saved;
    const { packed } = next;
    if (size.held) next.held = true;
    if (size.tidied) next.tidied = true;
    const fitAt = settled ? size.w : size.fitAt;
    if (fitAt !== undefined) next.fitAt = fitAt;
    if (holdsSaved) {
        next.saved = size.saved;
        if (size.padFromSaved) next.padFromSaved = true;
        if (size.fromContent) next.fromContent = true;
    }

    if (shaped) {
        if (!holdsSaved) next.h = rows;
        const answered = settled && report.asked === size.ask;
        if (size.ask !== undefined && !answered) next.ask = size.ask;
        if (packed && answered && size.ask !== undefined && rows !== size.ask)
            next.level = size.ask;
        if (size.pad && holdsSaved) next.pad = size.pad;
        if (size.pad && settled) next.level = stands;
        return withSize(base, id, next);
    }

    if (!holdsSaved) {
        const wanted =
            size.padFromSaved && size.saved !== undefined ? size.saved - rows : (size.pad ?? 0);
        const pad = clamp(wanted, 0, Math.max(0, flex.max - rows));
        next.h = rows + pad;
        if (pad) next.pad = pad;
        if (size.saved !== undefined && stands && stands > flex.max) next.level = stands;
    } else if (size.pad !== undefined) {
        next.pad = size.pad;
    }
    return withSize(base, id, next);
};

/**
 * Sets the height a reader or the packer chose: an ask for a shape card, a pad for a content card.
 * A card that has not reported yet, or a content card with a loaded height, is left as it is.
 */
export const setHeight = (state: RowsState, id: string, height: number): RowsState => {
    const size = state.size[id];
    if (!size || size.shaped === undefined) return state;
    const target = Math.round(height);
    const own: CardSize = { ...size };
    delete own.hold;
    delete own.level;
    if (size.shaped) {
        const asks = size.ask !== undefined || size.h !== target;
        return withSize(state, id, asks ? { ...own, ask: target } : own);
    }
    if (size.saved !== undefined) return state;

    const need = size.h - (size.pad ?? 0);
    const room = size.flex ? Math.max(0, size.flex.max - need) : Infinity;
    const pad = clamp(target - need, 0, room);
    const next: CardSize = { ...own, h: need + pad, pad };
    if (!pad) delete next.pad;
    return withSize(state, id, next);
};

/**
 * Sets a card's width and clears the heights chosen at another. A card that takes the width it is
 * drawn at takes the report it sent there, since it does not report again.
 */
export const setWidth = (state: RowsState, id: string, w: number): RowsState => {
    const size = state.size[id];
    if (!size) return state;
    const next: CardSize = { ...size, w: Math.round(w) };
    // A card that keeps its width does not report again, so its pad comes off here.
    if (size.pad && size.saved === undefined) next.h = size.h - size.pad;
    delete next.pad;
    delete next.ask;
    delete next.hold;
    delete next.level;
    if (next.w !== size.w) delete next.held;
    const sized = withSize(state, id, next);
    const report = state.drawn[id];
    if (next.w === size.w || report?.width !== next.w) return sized;
    return fit(sized, id, report);
};

// A card's choices from `before` over its measurement in `now`. At the same width a content card
// does not report again, so it keeps its present fit and takes the earlier pad within its present
// band. A shape card takes its earlier height within that band, since one that measures again
// keeps its present height when that is near its need. At another width a card takes its earlier
// size whole and reports again.
const restoredSize = (now: CardSize, before: CardSize): CardSize => {
    if (now.w !== before.w) return before;
    const next: CardSize = { ...withoutLine(now), ...lineState(before) };
    delete next.pad;
    delete next.ask;
    if (before.ask !== undefined) next.ask = before.ask;
    if (now.shaped !== false) {
        if (before.pad) next.pad = before.pad;
        const band = now.flex;
        if (now.shaped && (!band || (before.h >= band.min && before.h <= band.max))) {
            next.h = before.h;
        }
        return next;
    }
    const need = now.h - (now.pad ?? 0);
    const room = now.flex ? Math.max(0, now.flex.max - need) : Infinity;
    const pad = clamp(before.pad ?? 0, 0, room);
    next.h = need + pad;
    if (pad) next.pad = pad;
    return next;
};

/**
 * Puts back the reader's choices from `before` and keeps each card's present measurement, since its
 * content may have changed. A card removed since stays removed. A card added since keeps its place
 * after the card before it in reading order. A card that takes its earlier width back also takes
 * back its earlier `drawn` report unless it has sent a later one, because it may still be drawn at
 * its present width and then does not report again.
 */
export const restoreChoices = (now: RowsState, before: RowsState): RowsState => {
    const rows = before.rows
        .map((row) =>
            row.map((cell) => cell.filter((id) => now.size[id])).filter((cell) => cell.length),
        )
        .filter((row) => row.length);
    const order = readingOrder(now.rows);
    order.forEach((id, i) => {
        if (before.size[id]) return;
        const prev = order[i - 1];
        const at = prev === undefined ? null : locate(rows, prev);
        const was = prev === undefined ? null : locate(now.rows, prev);
        const here = locate(now.rows, id);
        if (!at || !was || !here) {
            rows.unshift([[id]]);
        } else if (was.r === here.r && was.c === here.c) {
            rows[at.r][at.c].splice(at.k + 1, 0, id);
        } else if (was.r === here.r) {
            rows[at.r].splice(at.c + 1, 0, [id]);
        } else {
            rows.splice(at.r + 1, 0, [[id]]);
        }
    });
    const size = Object.fromEntries(
        Object.entries(now.size).map(([id, s]) => {
            const earlier = before.size[id];
            return [id, earlier ? restoredSize(s, earlier) : s];
        }),
    );
    const drawn = { ...now.drawn };
    for (const [id, { w }] of Object.entries(now.size)) {
        const earlier = before.drawn[id];
        if (earlier && before.size[id] && before.size[id].w !== w) drawn[id] ??= earlier;
    }
    return { rows, size, drawn };
};

export const remove = (state: RowsState, id: string): RowsState => {
    if (!state.size[id]) return state;
    const next = cloneState(state);
    delete next.size[id];
    delete next.drawn[id];
    return { ...next, rows: detach(state.rows, id).rows };
};

export const rename = (
    state: RowsState,
    from: string,
    to: string,
    size: Pick<CardSize, 'w' | 'h'> | null = null,
): RowsState => {
    const was = state.size[from];
    if (!was || from === to) return state;
    if (state.size[to]) return remove(state, from);
    const gone = remove(state, from);
    const { w, h } = size ?? was;
    const next: CardSize = { w, h };
    if (!size && was.held) next.held = true;
    if (was.mine) next.mine = was.mine;
    if (was.tidied) next.tidied = true;
    if (was.packed) {
        next.packed = true;
        next.hold = shownHeight(was);
    } else if (!size && was.pad) {
        next.pad = was.pad;
    }
    return {
        rows: state.rows.map((row) => row.map((cell) => cell.map((id) => (id === from ? to : id)))),
        size: { ...gone.size, [to]: next },
        drawn: gone.drawn,
    };
};

type CellGeom = { index: number; x: number; w: number; cards: (Rect & { id: string })[] };
type LineGeom = { top: number; bottom: number; cells: CellGeom[] };
type RowGeom = { top: number; bottom: number; lines: LineGeom[] };

const savedHeight = (size: CardSize): number =>
    size.hold === undefined && size.level === undefined ? size.h : shownHeight(size);

// The rows at `cols`, split into lines and cells. `logical` measures each card by its saved height,
// ignoring asks and drawn heights. With `alone` each card has a line to itself and takes its height
// without its line's. `fills` names the cards drawn at the full `cols`.
const geometry = (
    state: RowsState,
    cols: number,
    {
        logical = false,
        alone = false,
        fills = () => false,
    }: { logical?: boolean; alone?: boolean; fills?: (id: string) => boolean } = {},
) => {
    const widthOf = (id: string) => (fills(id) ? cols : Math.min(state.size[id].w, cols));
    const heightOf = (id: string) => {
        const size = state.size[id];
        if (logical) return savedHeight(size);
        const shown = alone ? ownHeight(size) : shownHeight(size);
        if (size.w < cols && fills(id)) {
            const report = state.drawn[id];
            return report?.width === cols ? report.rows : shown;
        }
        if (size.w > cols) return state.drawn[id]?.rows ?? shown;
        return shown;
    };
    const rows: RowGeom[] = [];
    let y = 0;
    state.rows.forEach((row, ri) => {
        if (ri > 0) y += GAP;
        const lines: LineGeom[] = [];
        let line: LineGeom | null = null;
        let x = 0;
        row.forEach((cell, ci) => {
            const width = Math.max(...cell.map(widthOf));
            if (line && x + width > cols) {
                y = line.bottom + GAP;
                line = null;
            }
            if (!line) {
                line = { top: y, bottom: y, cells: [] };
                lines.push(line);
                x = 0;
            }
            let cy = line.top;
            const cards = cell.map((id) => {
                const h = heightOf(id);
                const rect = { id, col: x, row: cy, w: widthOf(id), h };
                cy += h + GAP;
                return rect;
            });
            line.cells.push({ index: ci, x, w: width, cards });
            line.bottom = Math.max(line.bottom, cy - GAP);
            x += width + GAP;
        });
        y = lines[lines.length - 1].bottom;
        rows.push({ top: lines[0].top, bottom: y, lines });
    });
    return { rows, height: y };
};

const rectsFrom = (rows: RowGeom[]) => {
    const rects: Record<string, Rect> = {};
    for (const row of rows) {
        for (const line of row.lines) {
            for (const cell of line.cells) {
                for (const { id, ...rect } of cell.cards) rects[id] = rect;
            }
        }
    }
    return rects;
};

export const oneColumn = (state: RowsState): RowsState =>
    withRows(
        state,
        readingOrder(state.rows).map((id) => [[id]]),
    );

export type Column = boolean | ((id: string) => boolean);

export const rectsOf = (
    state: RowsState,
    cols: number,
    { column = false }: { column?: Column } = {},
) => {
    const { rows, height } = geometry(column ? oneColumn(state) : state, cols, {
        alone: !!column,
        fills: typeof column === 'function' ? column : undefined,
    });
    return { rects: rectsFrom(rows), height };
};

const spareOf = (size: CardSize): number => {
    if (size.saved !== undefined) return size.pad ?? 0;
    if (size.shaped) return Math.max(0, (size.level ?? 0) - size.h);
    return savedHeight(size) - size.h + (size.pad ?? 0);
};

/**
 * The saved form. A card wider than `cols` sits alone on its line, so the rects keep `GAP` apart.
 */
export const saveOf = (state: RowsState, cols: number) => {
    const { rows } = geometry(state, cols, { logical: true });
    const layout = rectsFrom(rows);
    for (const id of Object.keys(layout)) {
        layout[id] = { ...layout[id], w: state.size[id].w };
    }
    const sizes = Object.entries(state.size);
    const mine: ReaderMarks = Object.fromEntries(
        sizes.flatMap(([id, { mine: mark, tidied }]) =>
            mark || tidied ? [[id, mark ?? 'tidied']] : [],
        ),
    );
    if (sizes.some(([, size]) => size.padFromSaved)) {
        return { layout, order: cloneRows(state.rows), mine };
    }
    const pads = Object.fromEntries(
        sizes.map(([id, size]) => [id, spareOf(size)] as const).filter(([, spare]) => spare),
    );
    return { layout, order: cloneRows(state.rows), pads, mine };
};

const hit = (rows: RowGeom[], x: number, y: number, dragW: number): DropTarget => {
    if (!rows.length || y < rows[0].top + BAND) return { type: 'row', index: 0 };
    for (let r = 0; r < rows.length; r++) {
        if (y < rows[r].bottom - BAND) return hitRow(rows[r], r, x, y, dragW);
        if (r === rows.length - 1) break;
        if (y < rows[r + 1].top + BAND) return { type: 'row', index: r + 1 };
    }
    return { type: 'row', index: rows.length };
};

const hitRow = (row: RowGeom, r: number, x: number, y: number, dragW: number): DropTarget => {
    const line = row.lines.find((l) => y < l.bottom + GAP / 2) ?? row.lines[row.lines.length - 1];
    for (const cell of line.cells) {
        if (x < cell.x + cell.w / 3) return { type: 'cell', row: r, index: cell.index };
        if (x >= cell.x + (2 * cell.w) / 3) continue;
        const { cards } = cell;
        const j = cards.findIndex((_, k) => k === cards.length - 1 || y < cards[k + 1].row);
        const card = cards[j];
        if (dragW <= STACK_WIDTH * cell.w && y >= card.row + STACK_FROM * card.h) {
            return { type: 'stack', row: r, cell: cell.index, index: j + 1 };
        }
        const before = x < cell.x + cell.w / 2;
        return { type: 'cell', row: r, index: before ? cell.index : cell.index + 1 };
    }
    return { type: 'cell', row: r, index: line.cells[line.cells.length - 1].index + 1 };
};

const sameTarget = (a: DropTarget, b: DropTarget) => {
    if (a.type === 'row' || b.type === 'row') return a.type === b.type && a.index === b.index;
    if (a.type === 'cell' || b.type === 'cell') {
        return a.type === b.type && a.row === b.row && a.index === b.index;
    }
    return a.row === b.row && a.cell === b.cell && a.index === b.index;
};

const NEAR = [-1, 0, 1].flatMap((dx) =>
    [-1, 0, 1].filter((dy) => dx || dy).map((dy) => [dx, dy] as const),
);

export const originOf = (state: RowsState, id: string): DropTarget | null =>
    detach(state.rows, id).origin;

/**
 * Where a card dragged to `point` lands. The target stays `prev` until the pointer is `DEEP` cells
 * inside another zone, so a zone edge does not flicker. Resolving again at the same point with the
 * result as `prev` returns it, so the drop equals the last preview.
 */
export const dragTarget = (
    state: RowsState,
    id: string,
    point: Point,
    prev: DropTarget | null,
    cols: number,
): DropTarget | null => {
    const size = state.size[id];
    if (!size) return null;
    // Inside its place the card stays there, because with the card taken out its neighbours slide
    // into that place.
    const own = rectsOf(state, cols).rects[id];
    const inside =
        own &&
        point.col >= own.col &&
        point.col < own.col + own.w &&
        point.row >= own.row &&
        point.row < own.row + own.h;
    if (inside) return originOf(state, id);
    const { rows } = geometry(withRows(state, detach(state.rows, id).rows), cols);
    const dragW = Math.min(size.w, cols);
    const raw = hit(rows, point.col, point.row, dragW);
    if (!prev || sameTarget(raw, prev)) return raw;
    const deep = NEAR.every(([dx, dy]) =>
        sameTarget(hit(rows, point.col + dx * DEEP, point.row + dy * DEEP, dragW), raw),
    );
    return deep ? raw : prev;
};

const orderTarget = (state: RowsState, id: string, index: number): DropTarget | null => {
    const own = readingOrder(state.rows).indexOf(id);
    if (index === own) return originOf(state, id);
    const { rows } = detach(state.rows, id);
    const others = readingOrder(rows);
    const earlier = index < own;
    const at = locate(rows, others[earlier ? index : index - 1]);
    if (!at) return null;
    const { r, c, k } = at;
    if (earlier) {
        return k > 0
            ? { type: 'stack', row: r, cell: c, index: k }
            : { type: 'cell', row: r, index: c };
    }
    return k < rows[r][c].length - 1
        ? { type: 'stack', row: r, cell: c, index: k + 1 }
        : { type: 'cell', row: r, index: c + 1 };
};

/**
 * Where a card dragged to `point` lands on a board drawn in one column. The point's height against
 * the middle of each other card picks the place. Every card is measured with the dragged card in
 * its place, so the pointer crosses the middle of each card it passes, whatever the heights. The
 * target stays `prev` until the pointer is `DEEP` cells past a middle, as in dragTarget.
 */
export const columnTarget = (
    state: RowsState,
    id: string,
    point: Point,
    prev: DropTarget | null,
    cols: number,
    column: Column = true,
): DropTarget | null => {
    if (!state.size[id]) return null;
    const { rects } = rectsOf(state, cols, { column });
    const others = readingOrder(state.rows).filter((other) => other !== id);
    const placeAt = (row: number) =>
        others.filter((other) => rects[other].row + rects[other].h / 2 < row).length;
    const raw = placeAt(point.row);
    const held = prev ? readingOrder(moveTo(state, id, prev).rows).indexOf(id) : -1;
    if (raw === held) return prev;
    const deep = placeAt(point.row - DEEP) === raw && placeAt(point.row + DEEP) === raw;
    return prev && !deep ? prev : orderTarget(state, id, raw);
};

const sameRows = (a: string[][][], b: string[][][]) => JSON.stringify(a) === JSON.stringify(b);

const sameShown = (a: CardSize, b: CardSize) =>
    a.w === b.w && a.pad === b.pad && a.ask === b.ask && shownHeight(a) === shownHeight(b);

export const sameLayout = (a: RowsState, b: RowsState): boolean => {
    if (a === b) return true;
    const ids = Object.keys(a.size);
    return (
        ids.length === Object.keys(b.size).length &&
        ids.every((id) => b.size[id] && sameShown(a.size[id], b.size[id])) &&
        sameRows(a.rows, b.rows)
    );
};

export const withMarks = (
    state: RowsState,
    ids: readonly string[],
    marks: ReaderMarks,
): RowsState =>
    ids
        .filter((id) => marks[id])
        .reduce((next, id) => {
            const mark = marks[id];
            return withSize(next, id, {
                ...next.size[id],
                ...(mark === 'tidied' ? { tidied: true } : { mine: mark }),
            });
        }, state);

export const claim = (state: RowsState, id: string, mine: 'moved' | 'sized'): RowsState => {
    const size = state.size[id];
    return withSize(state, id, {
        ...withoutLine(size),
        mine: size.mine === 'sized' || size.tidied ? 'sized' : mine,
    });
};

export const putAt = (state: RowsState, id: string, target: DropTarget): RowsState => {
    if (!locate(state.rows, id)) return state;
    const rows = insertAt(detach(state.rows, id).rows, id, target);
    return sameRows(rows, state.rows) ? state : withRows(state, rows);
};

export const moveTo = (state: RowsState, id: string, target: DropTarget): RowsState => {
    const next = putAt(state, id, target);
    return next === state ? state : claim(next, id, 'moved');
};

/**
 * Moves a card one place in reading order. Inside a stack it trades places with the card above or
 * below. Otherwise it crosses the adjacent cell (a stack counts as one) and lands in that cell's
 * row. At either end of the board `state` is returned.
 */
export const step = (state: RowsState, id: string, dir: -1 | 1): RowsState => {
    const rows = cloneRows(state.rows);
    const at = locate(rows, id);
    if (!at) return state;
    const { r, c, k } = at;
    const row = rows[r];
    const cell = row[c];
    const j = k + dir;
    if (j >= 0 && j < cell.length) {
        [cell[k], cell[j]] = [cell[j], cell[k]];
        return claim(withRows(state, rows), id, 'moved');
    }

    const [tr, tc] =
        dir < 0
            ? c > 0
                ? [r, c - 1]
                : [r - 1, (rows[r - 1]?.length ?? 0) - 1]
            : c < row.length - 1
              ? [r, c + 1]
              : [r + 1, 0];
    const targetRow = rows[tr];
    const target = targetRow?.[tc];
    if (!target) return state;

    cell.splice(k, 1);
    if (!cell.length) row.splice(c, 1);
    const place = targetRow.indexOf(target);
    targetRow.splice(dir < 0 ? place : place + 1, 0, [id]);
    const kept = rows.filter((each) => each.length);
    return claim(withRows(state, kept), id, 'moved');
};
