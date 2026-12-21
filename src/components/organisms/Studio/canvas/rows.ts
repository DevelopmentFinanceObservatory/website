// Relative .ts imports, so the node test runner loads this module as it is.
import type { FitReport } from './cards/types.ts';
import { clamp, GAP, KEY_NUMBER_START_W, type Rect } from './layout.ts';

/**
 * The Rows layout of the whiteboard. The state is a list of rows; a row is a
 * list of cells, left to right; a cell is a stack of card ids, top to bottom.
 * Positions are derived for a view width, so every width reads the same
 * state: a row wider than the view wraps onto further lines and keeps its
 * cards. Pure functions over `RowsState`, with no React and no DOM.
 */

export type CardSize = {
    w: number; // the card's own width
    h: number; // its last settled fit at `w`
    pad?: number; // rows a content card is held over its need
    ask?: number; // a height a shape card has been asked to take, open until answered
    // A loaded height, which is the card's first paint and is held until its
    // first settled fit. While it is held, `pad` is the loaded pad.
    saved?: number;
    // A key number loaded from a save without pads takes its pad from `saved`
    // at the first settled fit.
    padFromSaved?: boolean;
    flex?: FitReport['flex'];
    shaped?: boolean;
    // The card keeps the width of its outline or its save although it reads or
    // starts at another, so the cards beside it stay put. Another width ends it.
    held?: boolean;
};

export type RowsState = {
    rows: string[][][];
    size: Record<string, CardSize>;
    // The last report at a width other than `w` (a card drawn at `cols`),
    // kept whole so the card can take it when it takes that width. Display
    // state, absent from the save.
    drawn: Record<string, FitReport>;
};

type Point = { col: number; row: number };

// Where a dragged card lands, in the rows without it: a new row at `index`,
// a new cell at `index` of a row, or a place in a cell's stack.
export type DropTarget =
    | { type: 'row'; index: number }
    | { type: 'cell'; row: number; index: number }
    | { type: 'stack'; row: number; cell: number; index: number };

export type ArrivingCard = {
    id: string;
    turn?: number;
    // The size it starts at.
    w: number;
    h: number;
    small: boolean;
    // The widths it may take to fit a line, and its height at each. A card
    // without them keeps `w` and `h`.
    sizing?: { min: number; max: number; heightAt: (w: number) => number };
};

export type ArriveContext = {
    cols: number;
    turnOf: (id: string) => number | undefined;
    // A key number or a note, for the cards already on the board.
    small: (id: string) => boolean;
    // The width a card on the board starts at, and the widest arrival gives
    // it. They tell a card the reader widened (readerWidened). One without
    // widths never counts as widened.
    widths?: (id: string) => { start: number; max: number } | undefined;
    // An outline still waiting for its card. Every other id is a card.
    outline?: (id: string) => boolean;
};

type LoadingCard = { id: string; small: boolean };

// The pads a loaded card takes at its first settled fit. These are the save's
// `pads` when it has them. A save without them gives a key number its pad from
// its saved height and every other card none.
export type LoadedPads = { pads?: Record<string, number>; keyNumber: (id: string) => boolean };

const NO_PADS: LoadedPads = { keyNumber: () => false };

// Holds two default 22-cell cards and the gap between them, with a cell to
// spare. New cards are composed for a desktop-width board on any screen, and
// a narrower view wraps them.
export const ARRIVAL_COLS = 46;

// A card that closes a line widens toward this cell on every board, so rows end
// near the same cell and stay whole on a 46-cell board.
const LINE_END = ARRIVAL_COLS;

// An answer to a question about one card may stand beside that card. When
// false, it starts on the row below.
const BESIDE_ASKED_CARD: boolean = true;

// The narrowest start width and its gap. A line with less than this left has
// no room for another card beside its last.
const LEAST_ROOM = KEY_NUMBER_START_W + GAP;

export type { FitReport };

const BAND = 1; // how far the new-row zone at a row boundary reaches into each row
const DEEP = 0.75; // how far inside another zone the pointer goes before the target changes
const STACK_FROM = 0.6; // the lower 40% of a card stacks under it
const STACK_WIDTH = 1.5; // a dragged card wider than 1.5 times a cell does not stack there

export const emptyRows = (): RowsState => ({ rows: [], size: {}, drawn: {} });

// Copies the rows and the maps. A size entry is replaced whole when it changes.
const cloneState = (state: RowsState): RowsState => ({
    rows: cloneRows(state.rows),
    size: { ...state.size },
    drawn: { ...state.drawn },
});

const cloneRows = (rows: string[][][]) => rows.map((row) => row.map((cell) => [...cell]));

// The height a slot shows, which is an open ask within the card's band or else
// its fit.
export const shownHeight = (size: CardSize): number => {
    if (size.ask === undefined) return size.h;
    return size.flex ? clamp(size.ask, size.flex.min, size.flex.max) : size.ask;
};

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

// Takes the card out, then its cell if empty, then its row if empty.
// `origin` is the target that puts it back where it was.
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

// A target that no longer fits the rows (they changed under a drag) becomes
// a new row at the end.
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

// A height read from a save, held until the card's first settled fit.
const loadedSize = (
    id: string,
    { w, h }: { w: number; h: number },
    { pads, keyNumber }: LoadedPads,
): CardSize => {
    const size: CardSize = { w, h, saved: h };
    if (!pads) {
        if (keyNumber(id)) size.padFromSaved = true;
    } else if (pads[id]) {
        size.pad = pads[id];
    }
    return size;
};

/**
 * Rebuilds saved rows. Ids the order names that are not in `ids` (or have no
 * size) are dropped. Ids it lacks are left out, for the caller to `arrive`.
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
 * Reads a board saved as free rects into rows, keeping the reader's order and
 * side-by-side neighbours and closing only the gaps. Cards without a rect are
 * left out, for the caller to `arrive`.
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

    // Small cards one under the other count as one stack when a card beside
    // them runs alongside both. Each card of the stack then carries the
    // stack's rows as its span, so a card placed beside the stack and lower
    // than its first card joins the stack's row.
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

    // A card joins a row when it stacks under a small card of it or overlaps
    // any of its cards by half the shorter, measured on the cards or on their
    // spans. Testing stacked cards too keeps a card beside a stacked key
    // number in that key number's row. Every row so far is tested, so the
    // sort order of two side-by-side cards does not split them. A card that
    // qualifies for several rows merges them into the earliest.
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

    // Inside a row, cards whose column spans overlap form one cell, which is a
    // stack. A card side by side with a card of the cell starts the next cell,
    // since a stack cannot hold two cards beside each other.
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

// The row a new card goes to is the last one holding a card of its turn, else
// the row of the card its turn was asked about (`anchor`), else the last.
const hostRow = (
    rows: string[][][],
    { turn }: ArrivingCard,
    ctx: ArriveContext,
    anchor?: string,
): number => {
    const own =
        turn === undefined
            ? -1
            : rows.findLastIndex((row) =>
                  row.some((cell) => cell.some((o) => ctx.turnOf(o) === turn)),
              );
    if (own >= 0) return own;
    const asked =
        anchor === undefined ? -1 : rows.findIndex((row) => row.some((c) => c.includes(anchor)));
    return asked >= 0 ? asked : rows.length - 1;
};

// Whether the reader widened a card of the line. A card after the first cell
// may have closed the line when it arrived, and a key number or a note under a
// chart or table takes the stack's width, so each counts only past the widest
// width arrival gives it.
const readerWidened = (line: LineGeom, ctx: ArriveContext): boolean =>
    line.cells.some((cell, i) => {
        const mixed = cell.cards.some(({ id }) => !ctx.small(id));
        return cell.cards.some(({ id, w }) => {
            const widths = ctx.widths?.(id);
            const stacked = mixed && ctx.small(id);
            return !!widths && w > (i > 0 || stacked ? widths.max : widths.start);
        });
    });

// Joins a card to the last line of row `at` as drawn at `ctx.cols`, and returns
// the size it takes there, or null when the line has no place for it. A key
// number or a note goes under the line's last cell when the stack stays within
// a taller chart or table of the line. It takes the width of a stack of such
// cards, and under a chart or table the widest that fits. Any card goes beside
// the last cell when it fits at its narrowest. When no other card can follow it there,
// it widens toward LINE_END, unless the added width would make the line
// taller. A line the reader widened takes no card, so that it does not wrap on
// a narrower board. Mutates `rows`.
const joinRow = (
    rows: string[][][],
    state: RowsState,
    card: ArrivingCard,
    ctx: ArriveContext,
    at: number,
): { w: number; h: number } | null => {
    const { id, small, w, h, sizing } = card;
    const sizeAt = (width: number) => ({
        w: width,
        h: sizing && width !== w ? sizing.heightAt(width) : h,
    });
    const row = rows[at];
    const line = row && geometry(withRows(state, [row]), ctx.cols, false).rows[0].lines.at(-1);

    if (!line || readerWidened(line, ctx)) return null;

    const last = line.cells[line.cells.length - 1];
    const used = last.x + last.w;
    const isStack = (cell: CellGeom) => cell.cards.every((o) => ctx.small(o.id));

    if (small) {
        const width = isStack(last) ? last.w : Math.min(last.w, sizing?.max ?? w);
        const size = sizing ? sizeAt(width) : { w, h };
        const suits = sizing
            ? width >= sizing.min && width <= sizing.max
            : last.x + Math.max(last.w, w) <= ctx.cols;
        const tall = Math.max(
            line.top,
            ...line.cells.filter((cell) => !isStack(cell)).map(bottomOf),
        );
        if (suits && bottomOf(last) + GAP + size.h <= tall) {
            row[row.length - 1].push(id);
            return size;
        }
    }

    const room = ctx.cols - used - GAP;
    if (room < (sizing?.min ?? w)) return null;

    row.push([id]);
    const size = sizeAt(Math.min(w, room));
    const end = used + GAP + size.w;
    if (!sizing || ctx.cols - end >= LEAST_ROOM || end >= LINE_END - 1) return size;
    const wide = sizeAt(Math.min(sizing.max, room, size.w + LINE_END - end));
    return wide.h <= Math.max(size.h, line.bottom - line.top) ? wide : size;
};

// Places a card and returns the size it takes. It joins the last line of row
// `host`, else that of the row below, else it opens a row between the two. The
// row below is left out once `host` holds a card of the turn, so that no other
// question's card stands between two of one answer. No other card changes
// size, row or order. Mutates `rows`.
const placeIn = (
    rows: string[][][],
    state: RowsState,
    card: ArrivingCard,
    ctx: ArriveContext,
    host: number,
    anchor?: string,
): { w: number; h: number } => {
    const ids = rows[host]?.flat() ?? [];
    const belowAsked =
        !BESIDE_ASKED_CARD &&
        anchor !== undefined &&
        ids.includes(anchor) &&
        !ids.some((o) => ctx.turnOf(o) === card.turn);
    const holdsOwn = card.turn !== undefined && ids.some((o) => ctx.turnOf(o) === card.turn);
    const joined =
        (belowAsked ? null : joinRow(rows, state, card, ctx, host)) ??
        (holdsOwn ? null : joinRow(rows, state, card, ctx, host + 1));

    if (joined) return joined;

    rows.splice(host + 1, 0, [[card.id]]);
    return { w: card.w, h: card.h };
};

/**
 * Lands new cards one by one, so cards arriving together land as they would
 * singly. Cards already on the board are skipped. `anchors` names, by turn,
 * the card a turn was asked about, whose row a turn with no card on the board
 * goes to (hostRow).
 */
export const arrive = (
    state: RowsState,
    cards: ArrivingCard[],
    ctx: ArriveContext,
    anchors?: Readonly<Record<number, string>>,
): RowsState => {
    const next = cloneState(state);
    const batch = new Map(cards.map((card) => [card.id, card]));
    const local: ArriveContext = {
        cols: ctx.cols,
        turnOf: (id) => (batch.has(id) ? batch.get(id)?.turn : ctx.turnOf(id)),
        small: (id) => batch.get(id)?.small ?? ctx.small(id),
        widths: ctx.widths,
        outline: ctx.outline,
    };
    for (const card of cards) {
        if (next.size[card.id]) continue;
        const anchor = card.turn === undefined ? undefined : anchors?.[card.turn];
        const host = hostRow(next.rows, card, local, anchor);
        next.size[card.id] = placeIn(next.rows, next, card, local, host, anchor);
    }
    return next;
};

/**
 * Puts `card` in the place of the outline `from`, moving no landed card
 * sideways. With `keepsWidth` (a card of the outline's kind) it takes the
 * outline's width and its own height there, unless it needs more width. A card
 * of another width takes its own start size in the place. Where that would
 * overflow the line and the outline is the last of its row, the outline leaves
 * and the card is placed again from that row. A chart or table that comes for
 * a key number's or a note's outline leaves a stack in the same way, since
 * arrival stacks no chart or table under a card. While a landed card
 * shares the outline's cell or follows it in the row, the cell's width holds,
 * so a card that would change it, by taking another width or by leaving the
 * stack, keeps the outline's place and width.
 */
export const replaceOutline = (
    state: RowsState,
    from: string,
    card: ArrivingCard,
    ctx: ArriveContext,
    { keepsWidth, anchor }: { keepsWidth: boolean; anchor?: string },
): RowsState => {
    const at = locate(state.rows, from);
    if (!at || state.size[card.id]) return remove(state, from);
    const { w } = state.size[from];
    const { sizing } = card;
    const row = state.rows[at.r];
    const mates = row[at.c].filter((id) => id !== from);
    const pinned = [...mates, ...row.slice(at.c + 1).flat()].some((id) => !ctx.outline?.(id));
    const placeAgain = () => {
        const next = remove(state, from);
        const size = placeIn(next.rows, next, card, ctx, at.r, anchor);
        return { ...next, size: { ...next.size, [card.id]: size } };
    };

    const leavesStack = mates.length > 0 && !card.small && ctx.small(from);
    if (leavesStack && (!pinned || mates.some((id) => state.size[id].w >= w))) {
        return placeAgain();
    }
    if (keepsWidth && sizing && w >= sizing.min) {
        return rename(state, from, card.id, { w, h: sizing.heightAt(w) });
    }
    if (pinned) {
        const size = { w, h: sizing && w !== card.w ? sizing.heightAt(w) : card.h };
        return rename(state, from, card.id, w === card.w ? size : { ...size, held: true });
    }
    const { col } = rectsOf(withRows(state, [row]), ctx.cols).rects[from];
    return col + card.w <= ctx.cols || row.flat().at(-1) !== from
        ? rename(state, from, card.id, { w: card.w, h: card.h })
        : placeAgain();
};

/**
 * Takes the cards of one turn out of the rows and lands them again as one
 * arrival, at the place of the first of them in reading order, keeping
 * their sizes.
 */
export const gather = (
    state: RowsState,
    ids: string[],
    ctx: Pick<ArriveContext, 'cols' | 'small'>,
): RowsState => {
    const set = new Set(ids);
    const order = readingOrder(state.rows).filter((id) => set.has(id));
    if (!order.length) return state;

    const head = locate(state.rows, order[0]);
    if (!head) return state;
    const { r, c, k } = head;
    const keepsHead = c > 0 || k > 0;
    const left = state.rows
        .map((row) =>
            row.map((cell) => cell.filter((id) => !set.has(id))).filter((cell) => cell.length),
        )
        .filter((row, i) => row.length || i === r);
    // Row `r` may have emptied. It stays in `left` only as the splice point.
    const at = keepsHead ? r + 1 : r;
    const group: string[][][] = [];
    const local: ArriveContext = { cols: ctx.cols, small: ctx.small, turnOf: () => 0 };
    for (const id of order) {
        const { w, h } = state.size[id];
        const card = { id, turn: 0, w, h, small: ctx.small(id) };
        placeIn(group, state, card, local, group.length - 1);
    }
    const rows = left.toSpliced(at, 0, ...group).filter((row) => row.length);
    return withRows(state, rows);
};

const sameSize = (a: CardSize, b: CardSize) =>
    a.w === b.w &&
    a.h === b.h &&
    a.pad === b.pad &&
    a.ask === b.ask &&
    a.saved === b.saved &&
    a.padFromSaved === b.padFromSaved &&
    a.shaped === b.shaped &&
    a.held === b.held &&
    a.flex?.min === b.flex?.min &&
    a.flex?.max === b.flex?.max &&
    a.flex?.ideal === b.flex?.ideal &&
    a.flex?.tidyMin === b.flex?.tidyMin;

const withSize = (state: RowsState, id: string, size: CardSize): RowsState =>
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

const withoutDrawn = (state: RowsState, id: string): RowsState => {
    if (!(id in state.drawn)) return state;
    const drawn = { ...state.drawn };
    delete drawn[id];
    return { ...state, drawn };
};

/**
 * Takes a card's measurement. A report at a width other than the card's own
 * is display only, kept whole in `drawn`. A report at the card's own width
 * means it is drawn at that width, and drops the `drawn` one. A shape card
 * takes the reported height, and its open ask closes on the first settled
 * report that echoes it. A content card takes the reported height plus its
 * pad, within `flex.max`. A loaded pad, or for a key number from a save
 * without pads its loaded height, sets the pad at the first settled report.
 * Until then an unsettled report leaves a loaded height in place.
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
    const next: CardSize = { w: size.w, h: size.h, flex, shaped };
    if (size.held) next.held = true;
    if (holdsSaved) {
        next.saved = size.saved;
        if (size.padFromSaved) next.padFromSaved = true;
    }

    if (shaped) {
        if (!holdsSaved) next.h = rows;
        const answered = settled && report.asked === size.ask;
        if (size.ask !== undefined && !answered) next.ask = size.ask;
        return withSize(base, id, next);
    }

    if (!holdsSaved) {
        const wanted =
            size.padFromSaved && size.saved !== undefined ? size.saved - rows : (size.pad ?? 0);
        const pad = clamp(wanted, 0, Math.max(0, flex.max - rows));
        next.h = rows + pad;
        if (pad) next.pad = pad;
    } else if (size.pad !== undefined) {
        next.pad = size.pad;
    }
    return withSize(base, id, next);
};

/**
 * Sets the height a reader or Tidy chose: an ask for a shape card, a pad for
 * a content card. A card that has not reported yet, or a content card
 * holding a loaded height, is left as it is.
 */
export const setHeight = (state: RowsState, id: string, height: number): RowsState => {
    const size = state.size[id];
    if (!size || size.shaped === undefined) return state;
    const target = Math.round(height);
    if (size.shaped) return withSize(state, id, { ...size, ask: target });
    if (size.saved !== undefined) return state;

    const need = size.h - (size.pad ?? 0);
    const room = size.flex ? Math.max(0, size.flex.max - need) : Infinity;
    const pad = clamp(target - need, 0, room);
    const next: CardSize = { ...size, h: need + pad, pad };
    if (!pad) delete next.pad;
    return withSize(state, id, next);
};

/**
 * Sets a card's own width and clears its pad and ask. A card that takes the
 * width it is drawn at takes the report it sent there (height, `flex` and
 * shape), since its drawn width holds and it does not report again.
 */
export const setWidth = (state: RowsState, id: string, w: number): RowsState => {
    const size = state.size[id];
    if (!size) return state;
    const next: CardSize = { ...size, w: Math.round(w) };
    delete next.pad;
    delete next.ask;
    if (next.w !== size.w) delete next.held;
    const sized = withSize(state, id, next);
    const report = state.drawn[id];
    if (next.w === size.w || report?.width !== next.w) return sized;
    return fit(sized, id, report);
};

// A card's choices from `before` over its measurement in `now`. At the same
// width a content card keeps its present fit, since it does not report
// again, and takes the earlier pad within its present band. A shape card
// takes its earlier height within its present band. Its shape comes back
// with the undo, and a card measuring again keeps a height near its need, so
// the present height would hold where it is within that distance. At another
// width a card takes its earlier size whole and reports again at that width.
const restoredSize = (now: CardSize, before: CardSize): CardSize => {
    if (now.w !== before.w) return before;
    const next: CardSize = { ...now };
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
 * Puts back the reader's choices from `before` (the rows, each card's width,
 * pad and ask) and keeps each card's present measurement, so a card whose
 * content changed since keeps the height it needs now. A shape card takes
 * back the height its earlier shape gave. A card removed since
 * stays removed. A card added since keeps its place after the card before it
 * in reading order: in that card's stack, beside its cell, or in a new row
 * after its row, as it sits in `now`. A card that takes its earlier width back
 * takes back its earlier `drawn` report too, unless it has sent a later one.
 * It may be drawn at the width it has now, and then it does not report again.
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

/**
 * Puts `to` in the place of `from`, at its width and height, or at `size`.
 * At its own size a pad the reader set and a held width come with it, and the
 * first fit of `to` holds the pad within the band `to` reports.
 */
export const rename = (
    state: RowsState,
    from: string,
    to: string,
    size: Pick<CardSize, 'w' | 'h' | 'held'> | null = null,
): RowsState => {
    const was = state.size[from];
    if (!was || from === to) return state;
    if (state.size[to]) return remove(state, from);
    const gone = remove(state, from);
    const { w, h, held } = size ?? was;
    const next: CardSize = { w, h };
    if (held) next.held = true;
    if (!size && was.pad) next.pad = was.pad;
    return {
        rows: state.rows.map((row) => row.map((cell) => cell.map((id) => (id === from ? to : id)))),
        size: { ...gone.size, [to]: next },
        drawn: gone.drawn,
    };
};

type CellGeom = { index: number; x: number; w: number; cards: (Rect & { id: string })[] };
type LineGeom = { top: number; bottom: number; cells: CellGeom[] };
type RowGeom = { top: number; bottom: number; lines: LineGeom[] };

const bottomOf = ({ cards }: CellGeom): number => {
    const { row, h } = cards[cards.length - 1];
    return row + h;
};

// The rows at `cols`, split into lines and cells. `logical` measures each
// card by its saved height, ignoring asks and drawn heights.
// `fills` names the cards drawn at the full `cols`, each on a line of its own.
const geometry = (
    state: RowsState,
    cols: number,
    logical: boolean,
    fills: (id: string) => boolean = () => false,
) => {
    const widthOf = (id: string) => (fills(id) ? cols : Math.min(state.size[id].w, cols));
    const heightOf = (id: string) => {
        const size = state.size[id];
        if (logical) return size.h;
        if (size.w < cols && fills(id)) {
            const report = state.drawn[id];
            return report?.width === cols ? report.rows : shownHeight(size);
        }
        if (size.w > cols) return state.drawn[id]?.rows ?? shownHeight(size);
        return shownHeight(size);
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

/**
 * The rows with every card on a row of its own, in reading order (row by
 * row, left to right, a stack top to bottom). This is the one-column phone
 * layout, drawn from the rows without changing them.
 */
export const oneColumn = (state: RowsState): RowsState =>
    withRows(
        state,
        readingOrder(state.rows).map((id) => [[id]]),
    );

/**
 * Whether the board is drawn in one column (oneColumn). A function also names
 * the cards that fill the column, whatever their own width.
 */
export type Column = boolean | ((id: string) => boolean);

/**
 * Every card's rect as drawn at `cols`, and the height of the sheet. With
 * `column` each card takes a line of its own (oneColumn), at its width
 * clamped to `cols` or, when `column` names it, at `cols`. A card drawn wider
 * than its own width takes the height it last reported there.
 */
export const rectsOf = (
    state: RowsState,
    cols: number,
    { column = false }: { column?: Column } = {},
) => {
    const { rows, height } = geometry(
        column ? oneColumn(state) : state,
        cols,
        false,
        typeof column === 'function' ? column : undefined,
    );
    return { rects: rectsFrom(rows), height };
};

/**
 * The saved form: each card's place at `cols` with its own width and saved
 * height, the rows, and the cells each content card is held over its need.
 * A card wider than `cols` sits alone on its line, so the rects keep `GAP`
 * apart.
 */
export const saveOf = (state: RowsState, cols: number) => {
    const { rows } = geometry(state, cols, true);
    const layout = rectsFrom(rows);
    for (const id of Object.keys(layout)) {
        layout[id] = { ...layout[id], w: state.size[id].w };
    }
    const sizes = Object.entries(state.size);
    // A key number taking its pad from a save without pads has no pad to
    // write, so the save stays one without pads.
    if (sizes.some(([, size]) => size.padFromSaved)) {
        return { layout, order: cloneRows(state.rows) };
    }
    const pads = Object.fromEntries(
        sizes.filter(([, size]) => size.pad).map(([id, size]) => [id, size.pad ?? 0]),
    );
    return { layout, order: cloneRows(state.rows), pads };
};

// The raw target under a point, judged against the rows without the card.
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

/** The target that puts a card back where it is, used as a drag's first `prev`. */
export const originOf = (state: RowsState, id: string): DropTarget | null =>
    detach(state.rows, id).origin;

/**
 * Where a card dragged to `point` lands. The target stays `prev` until the
 * pointer is `DEEP` cells inside another zone, so a zone edge does not
 * flicker. Resolving again at the same point with the result as `prev`
 * returns it, so the drop equals the last preview.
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
    // Inside its own place the card stays there, because with the card taken
    // out its neighbours slide into that place.
    const own = rectsOf(state, cols).rects[id];
    const inside =
        own &&
        point.col >= own.col &&
        point.col < own.col + own.w &&
        point.row >= own.row &&
        point.row < own.row + own.h;
    if (inside) return originOf(state, id);
    const { rows } = geometry(withRows(state, detach(state.rows, id).rows), cols, false);
    const dragW = Math.min(size.w, cols);
    const raw = hit(rows, point.col, point.row, dragW);
    if (!prev || sameTarget(raw, prev)) return raw;
    const deep = NEAR.every(([dx, dy]) =>
        sameTarget(hit(rows, point.col + dx * DEEP, point.row + dy * DEEP, dragW), raw),
    );
    return deep ? raw : prev;
};

// The target that puts a card at `index` of the reading order of the other
// cards. Moving earlier it lands just before the card it comes to precede,
// and moving later just after the card it comes to follow: inside that
// card's stack when the place is between two of its cards, otherwise as a
// cell beside it in its row, as `step` moves a card.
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
 * Where a card dragged to `point` lands on a board drawn in one column
 * (oneColumn). The height of the point alone picks the place in reading
 * order, above or below the middle of each other card, and the target names
 * that place in the rows as saved (orderTarget). Every card is measured where
 * the column draws it with the dragged card in its own place. A card ahead
 * of the dragged card in its direction of travel stays there through the
 * drag, so the pointer crosses the middle of each card it passes, whatever
 * the heights, and a point inside the card's own place leaves it there. The
 * target stays `prev` until the pointer is `DEEP` cells past the middle of a
 * card, as in dragTarget. `column` is the column as drawn (Column).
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

/**
 * Whether two states hold the same cards in the same places at the same
 * sizes. `drawn` is display state and is left out.
 */
export const sameLayout = (a: RowsState, b: RowsState): boolean => {
    if (a === b) return true;
    const ids = Object.keys(a.size);
    return (
        ids.length === Object.keys(b.size).length &&
        ids.every((id) => b.size[id] && sameSize(a.size[id], b.size[id])) &&
        sameRows(a.rows, b.rows)
    );
};

/** Puts a card at a target. A drop that leaves the rows as they are returns `state`. */
export const moveTo = (state: RowsState, id: string, target: DropTarget): RowsState => {
    if (!locate(state.rows, id)) return state;
    const rows = insertAt(detach(state.rows, id).rows, id, target);
    return sameRows(rows, state.rows) ? state : withRows(state, rows);
};

/**
 * Moves a card one place in reading order. Inside a stack it trades places
 * with the card above or below. Otherwise (alone in its cell, at the top of
 * its stack moving earlier, or at its foot moving later) it leaves its cell
 * and crosses the adjacent cell in reading order (a stack counts as one
 * cell), landing in that cell's row just before it when moving earlier and
 * just after it when moving later. At either end of the board the state is
 * returned as it is.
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
        return withRows(state, rows);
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
    return withRows(
        state,
        rows.filter((each) => each.length),
    );
};
