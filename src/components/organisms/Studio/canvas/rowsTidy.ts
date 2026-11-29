// Relative .ts imports, so the node test runner loads this module as it is.
import { CONTENT_PAD, GAP } from './layout.ts';
import {
    type CardSize,
    cellWidth,
    rectsOf,
    rowWidth,
    type RowsState,
    setHeight,
    setWidth,
    shownHeight,
} from './rows.ts';

/**
 * Tidy neatens the arrangement the reader has. It keeps reading order and
 * the cards of each row together, whatever the view width. A row that wraps
 * at the view width stays one row, and its lines are sized and levelled one
 * by one. The only change of membership is a whole row joining the row
 * above. It runs in two steps, because a new width changes the height a
 * card needs. `tidyWidths` sets widths, and `levelRows` evens heights once
 * the resized cards have measured themselves again. Each returns the state
 * it was given when nothing changes.
 */

export type TidyContext = {
    cols: number;
    widthRange: (id: string) => { min: number; max: number };
    // The narrowest width a merge may squeeze the card to (layout's tidyFloor).
    floor: (id: string) => number;
    // A key number or a note.
    small: (id: string) => boolean;
    // A card drawn in its sparkline form at its present width.
    sparkline: (id: string) => boolean;
};

const PASSES = 20;
const ROUNDS = 4;
const STACK_SLACK = 1; // a folded stack may be this many rows taller than the tall card
const SQUEEZE = 0.15; // a merge narrows each card by at most 15%
const LEFTOVER = 0.35; // a row is widened when its leftover is at most 35% of its width
const GROWTH = 1.5; // a card grows to at most 150% of its width

type Draft = { state: RowsState; ctx: TidyContext; before: Record<string, number> };

const resize = (draft: Draft, id: string, w: number) => {
    if (draft.state.size[id].w !== w) draft.state = setWidth(draft.state, id, w);
};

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

// Small cards that follow a single tall card become a stack beside it while
// the stack stays within the tall card's height plus STACK_SLACK.
const foldStacks = (row: string[][], draft: Draft) => {
    const { ctx } = draft;
    const size = draft.state.size;
    const smallCell = (cell: string[]) =>
        cell.length === 1 && (ctx.small(cell[0]) || ctx.sparkline(cell[0]));
    const out: string[][] = [];
    let i = 0;
    while (i < row.length) {
        const cell = row[i++];
        out.push(cell);
        if (cell.length !== 1 || smallCell(cell)) continue;
        const room = shownHeight(size[cell[0]]) + STACK_SLACK;
        const stack: string[] = [];
        let height = -GAP;
        while (i < row.length && smallCell(row[i])) {
            const next = height + GAP + shownHeight(size[row[i][0]]);
            if (next > room) break;
            stack.push(row[i++][0]);
            height = next;
        }
        if (stack.length) out.push(stack);
    }
    return out;
};

// Every card of a stack takes the stack's width, within its own maximum.
// A sparkline keeps its width.
const unifyStacks = (row: string[][], draft: Draft) => {
    for (const cell of row) {
        if (cell.length < 2) continue;
        const width = cellWidth(draft.state, cell);
        for (const id of cell) {
            if (draft.ctx.sparkline(id)) continue;
            resize(draft, id, Math.min(width, draft.ctx.widthRange(id).max));
        }
    }
};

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

// The narrowest a merge may make a card: 85% of its width at the start of
// the round and its floor, whichever is wider, and never wider than it is.
// A sparkline is not narrowed.
const squeezeFloor = (draft: Draft, id: string) => {
    const { w } = draft.state.size[id];
    if (draft.ctx.sparkline(id)) return w;
    const before = draft.before[id] ?? w;
    const floor = Math.max(Math.ceil((1 - SQUEEZE) * before), draft.ctx.floor(id));
    return Math.min(w, floor);
};

// Narrows `cells` within their squeeze floors so that they fit one line,
// the squeeze shared by width. False, with nothing changed, when the floors
// do not allow it.
const squeezeOnto = (cells: string[][], draft: Draft) => {
    const over = rowWidth(draft.state, cells) - draft.ctx.cols;
    if (over <= 0) return true;
    const widths = cells.map((cell) => cellWidth(draft.state, cell));
    const room = cells.map(
        (cell, c) => widths[c] - Math.max(...cell.map((id) => squeezeFloor(draft, id))),
    );
    const grant = shareOut(over, widths, room);
    if (!grant) return false;
    cells.forEach((cell, c) => {
        const target = widths[c] - grant[c];
        for (const id of cell) resize(draft, id, Math.min(draft.state.size[id].w, target));
    });
    return true;
};

// A whole row joins the row above when the two fit one line, with a squeeze
// when they are a little too wide.
const mergeRows = (rows: string[][][], draft: Draft) => {
    const out: string[][][] = [];
    for (const row of rows) {
        const above = out.at(-1);
        const both = above ? [...above, ...row] : row;
        if (above && squeezeOnto(both, draft)) out[out.length - 1] = both;
        else out.push(row);
    }
    return out;
};

// Widens a line's cells to end flush with the view when its leftover is
// within LEFTOVER, or leaves the line as it is when the caps cannot take
// all of it. A line that ends flush keeps the cells that follow it on the
// next line.
const justify = (row: string[][], draft: Draft) => {
    if (row.length < 2) return;
    const { ctx } = draft;
    const widths = row.map((cell) => cellWidth(draft.state, cell));
    const used = rowWidth(draft.state, row);
    const left = ctx.cols - used;
    if (left <= 0 || left > LEFTOVER * used) return;

    const growable = (id: string) => !ctx.sparkline(id);
    const capOf = (id: string) => {
        const before = draft.before[id] ?? draft.state.size[id].w;
        return Math.min(ctx.widthRange(id).max, Math.floor(GROWTH * before));
    };
    const room = row.map((cell, c) => {
        const caps = cell.filter(growable).map(capOf);
        return caps.length ? Math.max(0, Math.min(...caps) - widths[c]) : 0;
    });
    const grant = shareOut(left, widths, room);
    if (!grant) return;

    row.forEach((cell, c) => {
        if (!grant[c]) return;
        const target = widths[c] + grant[c];
        for (const id of cell.filter(growable)) {
            const { w } = draft.state.size[id];
            resize(draft, id, Math.max(w, Math.min(target, capOf(id))));
        }
    });
};

const fingerprint = (rows: string[][][], state: RowsState) =>
    JSON.stringify([rows, rows.flat(2).map((id) => state.size[id].w)]);

// One round. The passes repeat until the rows and widths stop changing.
// Squeeze floors and growth caps are measured from the round's start.
const tidyRound = (state: RowsState, ctx: TidyContext): RowsState => {
    const before = Object.fromEntries(Object.entries(state.size).map(([id, s]) => [id, s.w]));
    const draft: Draft = { state, ctx, before };
    let rows = state.rows;
    for (let pass = 0; pass < PASSES; pass++) {
        const was = fingerprint(rows, draft.state);
        rows = linesOf(draft.state, rows, ctx.cols).map((lines) =>
            lines.flatMap((line) => foldStacks(line, draft)),
        );
        for (const row of rows) unifyStacks(row, draft);
        linesOf(draft.state, rows, ctx.cols).forEach((lines, r) => {
            if (lines.length > 1) squeezeOnto(rows[r], draft);
        });
        rows = mergeRows(rows, draft);
        for (const lines of linesOf(draft.state, rows, ctx.cols)) {
            for (const line of lines) justify(line, draft);
        }
        if (fingerprint(rows, draft.state) === was) break;
    }
    return { ...draft.state, rows };
};

const sameBoard = (a: RowsState, b: RowsState) =>
    JSON.stringify(a.rows) === JSON.stringify(b.rows) &&
    Object.keys(b.size).every((id) => a.size[id] === b.size[id]);

/**
 * The first step of Tidy, at the view width `ctx.cols`. It folds small cards
 * beside a tall card on the same line, gives a stack one width, squeezes a
 * wrapped row back onto one line when that takes at most SQUEEZE of each
 * card's width, merges whole rows upward, and widens each line that ends
 * near the edge. A row that still wraps stays one row. Rounds repeat, each
 * from the last one's result, until one changes nothing, so tidying a tidy
 * board returns it as it is. A changed width clears that card's pad and ask.
 */
export const tidyWidths = (state: RowsState, ctx: TidyContext): RowsState => {
    let current = state;
    for (let round = 0; round < ROUNDS; round++) {
        const next = tidyRound(current, ctx);
        if (sameBoard(next, current)) break;
        current = next;
    }
    return sameBoard(current, state) ? state : current;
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
