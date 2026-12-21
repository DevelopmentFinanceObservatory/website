// Relative .ts imports, so the node test runner loads this module as it is.
import { clamp, CONTENT_PAD, GAP, LEAST_WIDTH_SHARE } from './layout.ts';
import {
    type CardSize,
    readingOrder,
    rectsOf,
    type RowsState,
    setHeight,
    setWidth,
    shownHeight,
} from './rows.ts';

/**
 * Tidy packs the board for the width in view. It keeps the reading order and
 * cuts it into lines afresh, across rows and questions, with key numbers and
 * notes stacked beside a taller card. Widths are measured from the width each
 * card starts at, so a width the reader set is dropped and the result depends
 * only on the order, the cards' content and the view. It runs in two steps,
 * because a new width changes the height a card needs. `tidyWidths` sets the
 * rows and widths, and `levelRows` evens heights once the resized cards have
 * measured themselves again. Each returns the state it was given when nothing
 * changes.
 */

export type TidySizing = {
    // The width the card starts at, within `min` and `max`.
    start: number;
    // The widths Tidy may give the card in its view.
    min: number;
    max: number;
    // The height the card is estimated to need at a width.
    heightAt: (w: number) => number;
};

export type TidyContext = {
    cols: number;
    // A key number or a note, or a key number's placeholder.
    small: (id: string) => boolean;
    // Null for a sparkline or a placeholder, which keeps its width.
    sizing: (id: string) => TidySizing | null;
};

const LINE_CARDS = 8; // the most cards one line may hold, stacked ones included
const STACK_SLACK = 1; // a stack may be this many rows taller than the tall card
const GROWTH = 1.5; // a card grows to at most 150% of its start width
const STRETCH = 0.25; // a chart or table can be levelled up by a quarter of its height

// The cells of each row, grouped by the line `rectsOf` draws them on at
// `cols`. A cell's first card sits at its line's top, and each line starts
// below the one before.
const linesOf = (state: RowsState, rows: string[][][], cols: number): string[][][][] => {
    if (cols === Infinity) return rows.map((row) => [row]);
    const { rects } = rectsOf({ ...state, rows }, cols);
    return rows.map((row) => {
        const lines: string[][][] = [];
        let top: number | undefined;
        for (const cell of row) {
            const at = rects[cell[0]].row;
            if (at !== top) lines.push([]);
            top = at;
            lines[lines.length - 1].push(cell);
        }
        return lines;
    });
};

// What packing knows of a card.
type Card = {
    id: string;
    small: boolean;
    start: number;
    min: number;
    max: number;
    heightAt: (w: number) => number;
    // The rows levelling can add to the card at a width.
    stretchAt: (w: number) => number;
};

// One card or a stack, whose cards share one width.
type Cell = { cards: Card[]; start: number; min: number; max: number };
type Line = { cells: Cell[]; widths: number[] };

const cardOf = (state: RowsState, ctx: TidyContext, id: string): Card => {
    const small = ctx.small(id);
    const sizing = ctx.sizing(id);
    if (!sizing) {
        const { w, h, pad = 0 } = state.size[id];
        const heightAt = () => h - pad;
        return { id, small, start: w, min: w, max: w, heightAt, stretchAt: () => 0 };
    }
    const { start } = sizing;
    // The same widths are costed on many candidate lines.
    const heights = new Map<number, number>();
    const heightAt = (w: number) => {
        const h = heights.get(w) ?? sizing.heightAt(w);
        heights.set(w, h);
        return h;
    };
    return {
        id,
        small,
        start,
        min: Math.min(start, Math.max(Math.ceil(LEAST_WIDTH_SHARE * start), sizing.min)),
        max: Math.max(start, Math.min(Math.floor(GROWTH * start), sizing.max)),
        heightAt,
        stretchAt: (w) => (small ? CONTENT_PAD : Math.floor(STRETCH * heightAt(w))),
    };
};

// A cell of `cards`, or null when no width suits them all.
const cellOf = (cards: Card[]): Cell | null => {
    const min = Math.max(...cards.map((card) => card.min));
    const max = Math.min(...cards.map((card) => card.max));
    if (min > max) return null;
    return {
        cards,
        start: clamp(Math.max(...cards.map((card) => card.start)), min, max),
        min,
        max,
    };
};

const stackHeight = (cards: Card[], w?: number) =>
    cards.reduce((sum, card) => sum + card.heightAt(w ?? card.start) + GAP, -GAP);

const runOfSmall = (cards: Card[], from: number) => {
    const end = cards.findIndex((card, i) => i >= from && !card.small);
    return cards.slice(from, end < 0 ? undefined : end);
};

// The first cards of `run` that stack within the height of `tall`. A run of
// one is no stack.
const stackBeside = (run: Card[], tall: Card | undefined) => {
    if (!tall) return [];
    const room = tall.heightAt(tall.start) + STACK_SLACK;
    let count = run.length;
    while (count > 1 && stackHeight(run.slice(0, count)) > room) count--;
    return count > 1 ? run.slice(0, count) : [];
};

// The cards of a line grouped into cells, with the small cards on one side of
// each taller card stacked.
const stacked = (cards: Card[], side: 'before' | 'after'): Card[][] => {
    const cells: Card[][] = [];
    let i = 0;
    while (i < cards.length) {
        const run = runOfSmall(cards, i);
        const tall = side === 'after' ? cards[i - 1] : cards[i + run.length];
        const stack = stackBeside(run, tall?.small ? undefined : tall);
        const cell = stack.length ? stack : [cards[i]];
        cells.push(cell);
        i += cell.length;
    }
    return cells;
};

// The ways to set `cards` on one line. Each card has a cell of its own, or the
// small cards stack on one side of the taller ones.
const formsOf = (cards: Card[]): Cell[][] =>
    [cards.map((card) => [card]), stacked(cards, 'after'), stacked(cards, 'before')]
        .filter((form, i) => i === 0 || form.length < cards.length)
        .map((form) => form.map(cellOf))
        .filter((form): form is Cell[] => form.every((cell) => cell !== null));

// Shares `amount` whole cells across cells in proportion to `widths`, each
// within its `room`, largest remainder first and ties to the left. Null
// when the rooms cannot take all of it.
const shareOut = (amount: number, widths: number[], room: number[]): number[] | null => {
    if (room.reduce((sum, r) => sum + r, 0) < amount) return null;
    const grant = widths.map(() => 0);
    let left = amount;
    while (left > 0) {
        const open = widths.map((_, c) => c).filter((c) => room[c] > grant[c]);
        const total = open.reduce((sum, c) => sum + widths[c], 0);
        const exact = new Map(open.map((c) => [c, (left * widths[c]) / total]));
        const fraction = (c: number) => (exact.get(c) ?? 0) % 1;
        let given = 0;
        for (const c of open) {
            const share = Math.min(Math.floor(exact.get(c) ?? 0), room[c] - grant[c]);
            grant[c] += share;
            given += share;
        }
        for (const c of open.toSorted((p, q) => fraction(q) - fraction(p) || p - q)) {
            if (given >= left) break;
            if (room[c] > grant[c]) {
                grant[c] += 1;
                given += 1;
            }
        }
        if (!given) return null;
        left -= given;
    }
    return grant;
};

// The widths that set `cells` on one line of `cols`. They are narrowed to fit,
// or grown to end flush with the view when their maxima allow it, else as they
// start. Null when they do not fit. A lone cell too wide for the view keeps its
// start width, and the board draws it at `cols`.
const widthsFor = (cells: Cell[], cols: number): number[] | null => {
    const starts = cells.map((cell) => cell.start);
    const left = cols - starts.reduce((sum, w) => sum + w, 0) - GAP * (cells.length - 1);
    if (left < 0) {
        const room = cells.map((cell) => cell.start - cell.min);
        const grant = shareOut(-left, starts, room);
        if (grant) return starts.map((w, c) => w - grant[c]);
        return cells.length === 1 ? starts : null;
    }
    const room = cells.map((cell) => cell.max - cell.start);
    const grant = shareOut(left, starts, room);
    return grant ? starts.map((w, c) => w + grant[c]) : starts;
};

// What a line costs, in empty cells. It adds up the sheet the line takes (so
// height leads), the space past its last card, and the space under cards too
// short to level.
const lineCost = (cells: Cell[], widths: number[], cols: number): number => {
    const heights = cells.map((cell, c) => stackHeight(cell.cards, widths[c]));
    const height = Math.max(...heights);
    const used = widths.reduce((sum, w) => sum + w, 0) + GAP * (cells.length - 1);
    let cost = cols * (height + GAP) + Math.max(0, cols - used) * height;
    cells.forEach(({ cards }, c) => {
        const w = widths[c];
        const stretch = cards.reduce((sum, card) => sum + card.stretchAt(w), 0);
        cost += w * Math.max(0, height - heights[c] - stretch);
    });
    return cost;
};

// Cuts `cards`, in order, into the lines of least total cost.
const packLines = (cards: Card[], cols: number): Line[] => {
    type Best = { cost: number; from: number; line: Line | null };
    const best: Best[] = [{ cost: 0, from: 0, line: null }];
    for (let end = 1; end <= cards.length; end++) {
        let least: Best = { cost: Infinity, from: end - 1, line: null };
        for (let from = Math.max(0, end - LINE_CARDS); from < end; from++) {
            for (const cells of formsOf(cards.slice(from, end))) {
                const widths = widthsFor(cells, cols);
                if (!widths) continue;
                const cost = best[from].cost + lineCost(cells, widths, cols);
                if (cost < least.cost) least = { cost, from, line: { cells, widths } };
            }
        }
        best.push(least);
    }
    const lines: Line[] = [];
    for (let end = cards.length; end > 0; end = best[end].from) {
        const { line } = best[end];
        if (line) lines.unshift(line);
    }
    return lines;
};

/**
 * The first step of Tidy, at the view width `ctx.cols`. It cuts the reading
 * order into lines, each of which becomes a row, and gives every card its
 * width there. Nothing it reads is changed by its own result, so tidying a
 * tidy board returns it as it is. A changed width clears that card's pad and
 * ask.
 */
export const tidyWidths = (state: RowsState, ctx: TidyContext): RowsState => {
    const cards = readingOrder(state.rows).map((id) => cardOf(state, ctx, id));
    const lines = packLines(cards, ctx.cols);
    const rows = lines.map(({ cells }) => cells.map((cell) => cell.cards.map((card) => card.id)));
    let next = state;
    for (const { cells, widths } of lines) {
        cells.forEach((cell, c) => {
            for (const { id } of cell.cards) {
                if (next.size[id].w !== widths[c]) next = setWidth(next, id, widths[c]);
            }
        });
    }
    return JSON.stringify(rows) === JSON.stringify(state.rows) ? next : { ...next, rows };
};

type Range = { min: number; max: number; ideal: number };

// The heights Tidy may give a card. A shape card goes no lower than its
// `tidyMin`, so a table keeps every row it shows. A content card carries at
// most CONTENT_PAD rows over its need. A card that has not reported is fixed
// at the height it shows.
const tidyRange = (size: CardSize): Range => {
    const { flex } = size;
    if (!flex) {
        const h = shownHeight(size);
        return { min: h, max: h, ideal: h };
    }
    if (size.shaped) {
        const min = Math.min(flex.max, Math.max(flex.min, flex.tidyMin ?? flex.min));
        return { min, max: flex.max, ideal: Math.min(flex.max, Math.max(min, flex.ideal)) };
    }
    const max = Math.min(flex.max, flex.min + CONTENT_PAD);
    return { min: flex.min, max, ideal: Math.min(max, Math.max(flex.min, flex.ideal)) };
};

// Shares `amount` whole rows in proportion to `room`, largest remainder
// first, ties to the card lower in the stack.
const shareByRoom = (amount: number, room: number[]) => {
    const total = room.reduce((sum, r) => sum + r, 0);
    if (!amount || !total) return room.map(() => 0);
    const exact = room.map((r) => (amount * r) / total);
    const grant = exact.map(Math.floor);
    let left = amount - grant.reduce((sum, g) => sum + g, 0);
    const order = room
        .map((_, k) => k)
        .toSorted((p, q) => (exact[q] % 1) - (exact[p] % 1) || q - p);
    for (const k of order) {
        if (!left) break;
        if (grant[k] < room[k]) {
            grant[k] += 1;
            left -= 1;
        }
    }
    return grant;
};

// Each card's target height on one line, from the cards' ranges alone.
const rowTargets = (state: RowsState, row: string[][]): Map<string, number> => {
    const targets = new Map<string, number>();
    const ranges = row.map((cell) => cell.map((id) => tidyRange(state.size[id])));

    // A line of one cell has nothing to level against, so a card keeps a
    // height inside its range and takes its ideal from outside it.
    if (row.length === 1) {
        row[0].forEach((id, k) => {
            const { min, max, ideal } = ranges[0][k];
            const h = shownHeight(state.size[id]);
            if (h < min || h > max) targets.set(id, ideal);
        });
        return targets;
    }

    const total = (list: Range[], key: keyof Range) =>
        list.reduce((sum, r) => sum + r[key], 0) + GAP * (list.length - 1);
    const cells = ranges.map((list) => ({
        min: total(list, 'min'),
        max: total(list, 'max'),
        ideal: total(list, 'ideal'),
    }));
    const lo = Math.max(...cells.map((c) => c.min));
    const hi = Math.min(...cells.map((c) => c.max));
    let target = lo;
    if (lo <= hi) {
        const ideals = cells.map((c) => c.ideal).toSorted((p, q) => p - q);
        target = Math.min(hi, Math.max(lo, ideals[Math.floor((ideals.length - 1) / 2)]));
    }

    row.forEach((cell, c) => {
        const list = ranges[c];
        const diff = Math.min(target, cells[c].max) - cells[c].ideal;
        const room = list.map((r) => (diff > 0 ? r.max - r.ideal : r.ideal - r.min));
        const grant = shareByRoom(Math.abs(diff), room);
        cell.forEach((id, k) => targets.set(id, list[k].ideal + Math.sign(diff) * grant[k]));
    });
    return targets;
};

/**
 * The second step of Tidy. It evens heights inside each row, or only the
 * rows at the indexes given, from each card's `flex` alone. A row that wraps
 * at `cols` is levelled line by line, since each line has its own bottom.
 * Without `cols` a row is one line. A line takes the
 * lower median of its cells' ideal heights within the band every cell can
 * reach, or with no shared band the tallest minimum, which each cell meets
 * as far as its maximum allows. A shape card
 * receives its height as an ask and a content card as a pad; a card already
 * showing its target, or with no `flex` yet, is left alone.
 */
export const levelRows = (state: RowsState, rows?: number[], cols = Infinity): RowsState => {
    let next = state;
    const lines = linesOf(state, state.rows, cols);
    const indexes = rows ?? state.rows.map((_, r) => r);
    for (const r of indexes) {
        for (const line of lines[r] ?? []) {
            for (const [id, h] of rowTargets(state, line)) {
                const size = state.size[id];
                if (!size.flex || h === shownHeight(size)) continue;
                next = setHeight(next, id, h);
            }
        }
    }
    return next;
};

/**
 * The cards whose width `after` changed from `before`, each with its new
 * width. The second step waits for each one's settled report at that width.
 */
export const resizedCards = (before: RowsState, after: RowsState): Record<string, number> => {
    const resized: Record<string, number> = {};
    for (const [id, size] of Object.entries(after.size)) {
        const was = before.size[id];
        if (was && was.w !== size.w) resized[id] = size.w;
    }
    return resized;
};

/** The indexes of the rows that hold none of the `awaited` cards. */
export const readyRows = (state: RowsState, awaited: Iterable<string>): number[] => {
    const waiting = new Set(awaited);
    return state.rows.flatMap((row, r) =>
        row.some((cell) => cell.some((id) => waiting.has(id))) ? [] : [r],
    );
};
