// Relative .ts imports, so the node test runner loads this module as it is.
import type { Widget } from '../../../../lib/chat/widgets.ts';
import {
    type Band,
    clamp,
    CONTENT_PAD,
    GAP,
    isSmallKind,
    KEY_NUMBER_START_W,
    LEAST_WIDTH_SHARE,
} from './layout.ts';
import {
    type CardSize,
    readingOrder,
    rectsOf,
    type RowsState,
    setHeight,
    setWidth,
    shownHeight,
    withoutLine,
    withSize,
} from './rows.ts';

/**
 * The packer, which gives every board its lines. A board is a run of lines in
 * reading order. Each line ends at the board's right edge and its cells share a
 * bottom, except a line its cards cannot fill, such as a last line still
 * filling. Each line is a row of the state.
 *
 * `insertCards` puts new cards at the end of their question. `packRows` cuts
 * the cards of the rows named into lines and gives each its width and the
 * height its line is expected to stand at. `levelRows` evens a line once every
 * card of it has measured itself at that width. Widths and heights are taken
 * from the cards' content and the view alone, so the same cards in the same
 * order give the same lines. Tidy packs every row, the reader's too. A row
 * holding a card the reader moved or resized (`mine`) is otherwise left alone.
 * Each function returns the state it was given when nothing changes.
 */

export type TidySizing = {
    // The width the card starts at, within `min` and `max`.
    start: number;
    // The widths the card may take in its view.
    min: number;
    max: number;
    // The heights the card is estimated to take at a width.
    bandAt: (w: number) => Band;
};

export type TidyContext = {
    cols: number;
    // What the card, or a placeholder's card, reads as.
    kind: (id: string) => Widget['kind'];
    // The question the card answers. Undefined stands for one of its own.
    turnOf: (id: string) => number | undefined;
    // The widths and heights open to a card now `w` wide. Null for a
    // sparkline, which keeps its width.
    sizing: (id: string, w: number) => TidySizing | null;
};

export type NewCard = { id: string; w: number; h: number };

const LINE_CARDS = 8; // the most cards one line may hold, stacked ones included
const SPLIT_ROWS = 12; // what splitting a question over two lines costs, in rows of the board
const OPEN_ROWS = 20; // what a line short of the edge costs, other than the last, in rows of the board
const STACK_OVER = 8; // how many rows a stack may stand over the tallest its neighbour can be
const RAISE_MOST = 5; // the most rows a small card is raised over the height it needs
const RAISE_PAIR = 7; // the same for a key number alone with a chart of its own question
const SNAP = 2; // how far an edge moves to meet one of the line above
// The narrowest start width and its gap. A lone card with less than this left
// beside it fills its line, since no other card can follow it there.
const LEAST_ROOM = KEY_NUMBER_START_W + GAP;

// What packing knows of a card.
type Card = {
    id: string;
    kind: Widget['kind'];
    small: boolean;
    turn: number | string;
    start: number;
    min: number;
    max: number;
    bandAt: (w: number) => Band;
};

// One card or a stack, whose cards share one width.
type Cell = { cards: Card[]; start: number; min: number; max: number };
type Line = { cells: Cell[]; widths: number[] };

// The narrowest a card is packed.
const leastWidth = ({ start, min }: TidySizing, small: boolean) =>
    Math.min(start, Math.max(min, small ? 0 : Math.ceil(LEAST_WIDTH_SHARE * start)));

/** Whether the packer may give the card the width `w`, which it now has. */
export const takesWidth = (ctx: TidyContext, id: string, w: number): boolean => {
    const sizing = ctx.sizing(id, w);
    return !sizing || (w >= leastWidth(sizing, isSmallKind(ctx.kind(id))) && w <= sizing.max);
};

const cardOf = (state: RowsState, ctx: TidyContext, id: string): Card => {
    const size = state.size[id];
    const kind = ctx.kind(id);
    const small = isSmallKind(kind);
    const turn = ctx.turnOf(id) ?? id;
    const sizing = ctx.sizing(id, size.w);
    if (!sizing) {
        const { w } = size;
        return { id, kind, small, turn, start: w, min: w, max: w, bandAt: () => tidyBand(size) };
    }
    const { start, max } = sizing;
    // How far the card's measured height is from its estimate, which holds at
    // its other widths too. A small card shorter than its estimate saved a line
    // of text at that width alone.
    const measured = size.flex && size.fitAt === size.w ? tidyBand(size) : null;
    const error = measured ? measured.min - sizing.bandAt(size.w).min : 0;
    const off = small ? Math.max(0, error) : error;
    // The same widths are costed on many candidate lines.
    const bands = new Map<number, Band>();
    const bandAt = (w: number) => {
        const known = bands.get(w);
        if (known) return known;
        const guess = sizing.bandAt(w);
        const { min, max, ideal } =
            measured && size.w === w
                ? measured
                : { min: guess.min + off, max: guess.max + off, ideal: guess.ideal + off };
        const band = { min, max: small ? Math.min(max, ideal + RAISE_MOST) : max, ideal };
        bands.set(w, band);
        return band;
    };
    const min = leastWidth(sizing, small);
    return { id, kind, small, turn, start, min, max: Math.max(start, max), bandAt };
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

// The band of cards standing one under the other.
const stackBand = (bands: Band[]): Band => {
    const total = (key: keyof Band) =>
        bands.reduce((sum, band) => sum + band[key], 0) + GAP * (bands.length - 1);
    return { min: total('min'), max: total('max'), ideal: total('ideal') };
};

// The height of a line whose cells have these bands. A tall cell comes down to
// where the others can reach, and past their bands no further than its own
// least height, which the others are then raised to.
const lineHeight = (bands: Band[]): number => {
    const lo = Math.max(...bands.map((band) => band.min));
    const hi = Math.min(...bands.map((band) => band.max));
    if (lo > hi) return lo;
    const ideals = bands.map((band) => band.ideal).toSorted((p, q) => p - q);
    return clamp(ideals[Math.floor((ideals.length - 1) / 2)], lo, hi);
};

const bandOf = ({ cards }: Cell, w: number) => stackBand(cards.map((card) => card.bandAt(w)));

// How many of the first cards of `run` are small cards of one question.
const smallRun = (run: Card[]): number => {
    const end = run.findIndex((card) => !card.small || card.turn !== run[0].turn);
    return end < 0 ? run.length : end;
};

// The first small cards of one question in `run` that can stand within `over`
// rows of the tallest `tall` can be. One card is no stack.
const stackBeside = (run: Card[], tall: Card | undefined, over: number) => {
    if (!tall) return [];
    const room = tall.bandAt(tall.start).max + over;
    let count = smallRun(run);
    const heightOf = (cards: Card[]) => {
        const w = Math.max(...cards.map((card) => card.start));
        return stackBand(cards.map((card) => card.bandAt(w))).min;
    };
    while (count > 1 && heightOf(run.slice(0, count)) > room) count--;
    return count > 1 ? run.slice(0, count) : [];
};

// The cards of a line grouped into cells, with the small cards on one side of
// each taller card stacked.
const stacked = (cards: Card[], side: 'before' | 'after', over: number): Card[][] => {
    const cells: Card[][] = [];
    let i = 0;
    while (i < cards.length) {
        const tall =
            side === 'after'
                ? cards.slice(0, i).findLast((card) => !card.small)
                : cards.slice(i).find((card) => !card.small);
        const stack = cards[i].small ? stackBeside(cards.slice(i), tall, over) : [];
        const cell = stack.length ? stack : [cards[i]];
        cells.push(cell);
        i += cell.length;
    }
    return cells;
};

// The ways to set `cards` on one line. Each card has a cell of its own, or the
// small cards stack on one side of the taller ones, within their height or a
// little over it. A taller card is then raised, which lineCost charges for.
const formsOf = (cards: Card[]): Cell[][] =>
    [
        cards.map((card) => [card]),
        ...[0, STACK_OVER].flatMap((over) => [
            stacked(cards, 'after', over),
            stacked(cards, 'before', over),
        ]),
    ]
        .filter((form, i) => i === 0 || form.length < cards.length)
        .map((form) => form.map(cellOf))
        .filter((form): form is Cell[] => form.every((cell) => cell !== null));

const sum = (list: number[]) => list.reduce((total, each) => total + each, 0);

// The weight each cell shares a line by. Cells of one kind weigh the same, so
// they come out the same width to a cell. A table's columns set its own.
const weightsOf = (cells: Cell[]): number[] => {
    const alike = (cell: Cell) => cells.filter((o) => o.cards[0].kind === cell.cards[0].kind);
    return cells.map((cell) => {
        if (cell.cards[0].kind === 'table') return cell.start;
        const group = alike(cell);
        return sum(group.map((o) => o.start)) / group.length;
    });
};

// Shares `total` cells out by weight, each cell within its widths. The cells
// left over go to the left.
const shareOut = (cells: Cell[], total: number): number[] => {
    const weights = weightsOf(cells);
    const widths = cells.map((cell) => cell.min);
    for (let left = total - sum(widths); left > 0; left--) {
        let least = -1;
        cells.forEach((cell, c) => {
            if (widths[c] >= cell.max) return;
            const share = (at: number) => (widths[at] + 1) / weights[at];
            if (least < 0 || share(c) < share(least)) least = c;
        });
        if (least < 0) break;
        widths[least]++;
    }
    return widths;
};

// The widths that set `cells` on one line of `cols`, or null when they do not
// fit. They end at the view's edge when their widest widths reach it. Cells
// that cannot reach it, and a lone card another can still follow, keep their
// start widths. A lone card too wide for the view keeps its start width, and
// the board draws it at `cols`.
const widthsFor = (cells: Cell[], cols: number): number[] | null => {
    const room = cols - GAP * (cells.length - 1);
    const starts = cells.map((cell) => cell.start);
    if (sum(cells.map((cell) => cell.min)) > room) return cells.length === 1 ? starts : null;
    const open = cells.length === 1 && room - starts[0] >= LEAST_ROOM;
    const fills = sum(cells.map((cell) => cell.max)) >= room;
    return (fills && !open) || sum(starts) > room ? shareOut(cells, room) : starts;
};

// Whether the line is one key number and one chart that answer one question.
const isPair = (cells: Cell[]): boolean => {
    const cards = cells.flatMap((cell) => cell.cards);
    return (
        cells.length === 2 &&
        cards.length === 2 &&
        cards[0].turn === cards[1].turn &&
        ['key_number', 'chart'].every((kind) => cards.some((card) => card.kind === kind))
    );
};

// The most rows a line may raise its small cards.
const raiseOf = (cells: Cell[]): number => (isPair(cells) ? RAISE_PAIR : RAISE_MOST);

// The tallest a cell of small cards is raised to at `w`. Other cells have no
// such limit.
const reachOf = (cell: Cell, w: number, raise = RAISE_MOST): number =>
    cell.cards[0].small ? bandOf(cell, w).ideal + raise * cell.cards.length : Infinity;

// Whether the line would raise a small card past its reach.
const stretches = (cells: Cell[], widths: number[], raise = raiseOf(cells)): boolean => {
    const height = lineHeight(cells.map((cell, c) => bandOf(cell, widths[c])));
    return cells.some((cell, c) => height > reachOf(cell, widths[c], raise));
};

// `widths` with the tallest cells narrowed until no small card is stretched,
// since a narrower chart is a lower one. With `fills` the small cards take the
// cells it gives up. Null where that does not reach.
const lowered = (
    cells: Cell[],
    widths: number[],
    { fills, raise }: { fills: boolean; raise: number },
): number[] | null => {
    const next = [...widths];
    const least = (c: number) => bandOf(cells[c], next[c]).min;
    const small = (c: number) => cells[c].cards[0].small;
    while (stretches(cells, next, raise)) {
        const [from] = [...cells.keys()]
            .filter((c) => !small(c) && next[c] > cells[c].min)
            .toSorted((p, q) => least(q) - least(p) || next[q] - next[p]);
        const [to] = [...cells.keys()]
            .filter((c) => small(c) && next[c] < cells[c].max)
            .toSorted((p, q) => next[p] - next[q]);
        if (from === undefined || (fills && to === undefined)) return null;
        next[from]--;
        if (fills) next[to]++;
    }
    return next;
};

// The widths that set `cells` on one line of `cols` with no small card
// stretched: those of widthsFor, narrowed where they must be, then those with
// the small cards no wider than they start, where their words wrap and they need
// more height, and short of that widths near the start widths, whose line ends
// early. A key number and its question's chart are raised past RAISE_MOST only where that alone sets them on
// one line. Null where nothing does.
const widthsOf = (cells: Cell[], cols: number): number[] | null => {
    const widths = widthsFor(cells, cols);
    if (!widths || cells.length === 1) return widths;
    const starts = cells.map((cell) => cell.start);
    const fills = lengthOf(widths) === cols;
    const held = () =>
        widthsFor(
            cells.map((cell) => (cell.cards[0].small ? { ...cell, max: cell.start } : cell)),
            cols,
        );
    const within = (raise: number) =>
        lowered(cells, widths, { fills, raise }) ??
        (fills ? lowered(cells, held() ?? widths, { fills, raise }) : null) ??
        (lengthOf(starts) < cols ? lowered(cells, starts, { fills: false, raise }) : null);
    return within(RAISE_MOST) ?? (isPair(cells) ? within(RAISE_PAIR) : null);
};

// How far a line reaches.
const lengthOf = (widths: number[]) => sum(widths) + GAP * (widths.length - 1);

// What a line costs, in empty cells. It adds up the sheet the line takes (so
// height leads), the space past its last card, and the space a card is raised
// by past its own band.
const lineCost = (cells: Cell[], widths: number[], cols: number): number => {
    const bands = cells.map((cell, c) => bandOf(cell, widths[c]));
    const height = lineHeight(bands);
    const used = lengthOf(widths);
    return (
        cols * (height + GAP) +
        Math.max(0, cols - used) * height +
        sum(bands.map((band, c) => widths[c] * Math.max(0, height - band.max)))
    );
};

// Whether a line from `from` to `end` starts a question beside another's cards
// and leaves the rest of it for the next line.
const splits = (cards: Card[], from: number, end: number) =>
    end < cards.length &&
    cards[end].turn === cards[end - 1].turn &&
    cards[from].turn !== cards[end - 1].turn;

// Cuts `cards`, in order, into the lines of least total cost.
const packLines = (cards: Card[], cols: number): Line[] => {
    type Best = { cost: number; from: number; line: Line | null };
    const best: Best[] = [{ cost: 0, from: 0, line: null }];
    for (let end = 1; end <= cards.length; end++) {
        let least: Best = { cost: Infinity, from: end - 1, line: null };
        for (let from = Math.max(0, end - LINE_CARDS); from < end; from++) {
            const before = best[from].cost + (splits(cards, from, end) ? cols * SPLIT_ROWS : 0);
            const last = end === cards.length;
            for (const cells of formsOf(cards.slice(from, end))) {
                const widths = widthsOf(cells, cols);
                if (!widths) continue;
                const open = !last && lengthOf(widths) < cols ? cols * OPEN_ROWS : 0;
                const cost = before + open + lineCost(cells, widths, cols);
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

// The right edges of a line's cells.
const edgesOf = (widths: number[]): number[] => {
    let x = -GAP;
    return widths.map((w) => (x += GAP + w));
};

// The lines `row` is drawn on at `cols`.
const drawnLines = (state: RowsState, row: string[][], cols: number): string[][][] => {
    const { rects } = rectsOf({ ...state, rows: [row] }, cols);
    const lines: string[][][] = [];
    row.forEach((cell, c) => {
        if (c && rects[cell[0]].row === rects[row[c - 1][0]].row)
            lines[lines.length - 1].push(cell);
        else lines.push([cell]);
    });
    return lines;
};

// The right edges of the last line `row` is drawn on at `cols`.
const edgesUnder = (state: RowsState, row: string[][] | undefined, cols: number): number[] => {
    const line = row && drawnLines(state, row, cols).at(-1);
    return line ? edgesOf(line.map((cell) => Math.max(...cell.map((id) => state.size[id].w)))) : [];
};

// The widths of a line that does not reach the edge of the view, with each
// cell's right edge moved to the nearest of `above` within SNAP cells. Widths
// that would stretch a small card are left as they were.
const snapped = ({ cells, widths }: Line, above: number[], cols: number): number[] => {
    if (lengthOf(widths) >= cols) return widths;
    let x = 0;
    const next = cells.map((cell, c) => {
        const end = x + widths[c];
        const [near = end] = above
            .filter((edge) => Math.abs(edge - end) <= SNAP && edge - x >= cell.min)
            .filter((edge) => edge - x <= cell.max)
            .toSorted((p, q) => Math.abs(p - end) - Math.abs(q - end) || p - q);
        const w = near - x;
        x = near + GAP;
        return w;
    });
    return stretches(cells, next) ? widths : next;
};

// The height of each card of a stack that stands `height` rows tall. Within
// the cards' bands the difference is shared by the room each has, and past
// them the rest is shared evenly.
const stackHeights = (bands: Band[], height: number): number[] => {
    const whole = stackBand(bands);
    const diff = clamp(height, whole.min, whole.max) - whole.ideal;
    const room = bands.map((band) => (diff > 0 ? band.max - band.ideal : band.ideal - band.min));
    const grant = shareByRoom(Math.abs(diff), room);
    const over = Math.max(0, height - whole.max);
    return bands.map(
        ({ ideal }, k) =>
            ideal + Math.sign(diff) * grant[k] + Math.floor((over + k) / bands.length),
    );
};

// Shares `amount` whole rows in proportion to `room`, largest remainder
// first, ties to the card lower in the stack.
const shareByRoom = (amount: number, room: number[]) => {
    const total = sum(room);
    if (!amount || !total) return room.map(() => 0);
    const exact = room.map((r) => (amount * r) / total);
    const grant = exact.map(Math.floor);
    let left = amount - sum(grant);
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

const sameRow = (a: string[][], b: string[][]) => JSON.stringify(a) === JSON.stringify(b);

// The widths a line already stands at, or null when it is new. A line the
// packer filled keeps them while its cards may have them, so a card that came
// out a little wider than its placeholder's guess moves nothing beside it.
const standsAt = (
    state: RowsState,
    { cells }: Line,
    was: readonly string[][][],
    cols: number,
): number[] | null => {
    const row = cells.map((cell) => cell.cards.map((card) => card.id));
    const laid = row.flat().every((id) => state.size[id].packed);
    if (!laid || !was.some((o) => sameRow(o, row))) return null;
    const widths = row.map(([id]) => state.size[id].w);
    const taken = cells.every(({ cards, min, max }, c) => {
        const w = widths[c];
        return w >= min && w <= max && cards.every((card) => state.size[card.id].w === w);
    });
    return taken && lengthOf(widths) === cols && !stretches(cells, widths) ? widths : null;
};

/** Whether the packed line of `id` would stand a small card too tall. */
export const isStretched = (state: RowsState, ctx: TidyContext, id: string): boolean => {
    const row = state.rows.find((each) => holds(each, (o) => o === id));
    if (!row || isReaders(state, row)) return false;
    const cells = row
        .map((cell) => cellOf(cell.map((each) => cardOf(state, ctx, each))))
        .filter((cell) => cell !== null);
    return (
        cells.length === row.length &&
        stretches(
            cells,
            row.map(([first]) => state.size[first].w),
        )
    );
};

// The height cards take one under the other.
const stackedHeight = (sizes: CardSize[]): number =>
    sum(sizes.map((size) => shownHeight(size) + GAP)) - GAP;

// Sets a line's widths, and the height each card is expected to stand at. A
// line already laid with these cards and widths keeps its heights too, unless a
// small card took the place of a taller one.
const layLine = (
    state: RowsState,
    { cells, widths }: Line,
    was: readonly string[][][],
): RowsState => {
    const row = cells.map((cell) => cell.cards.map((card) => card.id));
    const stands =
        was.some((o) => sameRow(o, row)) &&
        cells.every((cell, c) => {
            const sizes = cell.cards.map(({ id }) => state.size[id]);
            return (
                sizes.every(({ w, packed }) => packed && w === widths[c]) &&
                stackedHeight(sizes) <= reachOf(cell, widths[c], raiseOf(cells))
            );
        });
    const height = lineHeight(cells.map((cell, c) => bandOf(cell, widths[c])));
    let next = state;
    cells.forEach(({ cards }, c) => {
        const heights = stackHeights(
            cards.map((card) => card.bandAt(widths[c])),
            height,
        );
        cards.forEach(({ id }, k) => {
            if (stands) {
                next = withSize(next, id, { ...next.size[id], packed: true });
                return;
            }
            next = setWidth(next, id, widths[c]);
            next = withSize(next, id, { ...next.size[id], packed: true, hold: heights[k] });
        });
    });
    return next;
};

// The height a line stands at.
const standing = (state: RowsState, row: string[][]): number =>
    Math.max(...row.map((cell) => stackedHeight(cell.map((id) => state.size[id]))));

const isReaders = (state: RowsState, row: string[][]) =>
    row.some((cell) => cell.some((id) => state.size[id].mine));

/**
 * Packs the rows that hold a card of `ids`, or every row, for the view width
 * `ctx.cols`. Rows that follow one another are cut into lines as one run. A
 * row that is the reader's keeps its place and ends the run before it.
 */
export const packRows = (
    state: RowsState,
    ctx: TidyContext,
    ids?: ReadonlySet<string>,
): RowsState => {
    let next = state;
    const rows: string[][][] = [];
    let run: string[][][] = [];
    const flush = () => {
        const cards = readingOrder(run).map((id) => cardOf(state, ctx, id));
        for (const line of packLines(cards, ctx.cols)) {
            const widths =
                standsAt(state, line, run, ctx.cols) ??
                snapped(line, edgesUnder(next, rows.at(-1), ctx.cols), ctx.cols);
            next = layLine(next, { ...line, widths }, run);
            rows.push(line.cells.map((cell) => cell.cards.map((card) => card.id)));
        }
        run = [];
    };
    for (const row of state.rows) {
        const named = !ids || row.some((cell) => cell.some((id) => ids.has(id)));
        if (named && !isReaders(state, row)) {
            run.push(row);
        } else {
            flush();
            rows.push(row);
        }
    }
    flush();
    return JSON.stringify(rows) === JSON.stringify(state.rows) ? next : { ...next, rows };
};

/**
 * Tidy, at the view width `ctx.cols`. It drops every size and place the reader
 * chose but the order, and packs the whole board. A card keeps a height or a
 * row count they chose where its line has room for it, so one they resized is
 * marked `tidied`.
 */
export const tidyWidths = (state: RowsState, ctx: TidyContext): RowsState => {
    let next = state;
    for (const [id, size] of Object.entries(state.size)) {
        if (!size.mine) continue;
        const { mine, ...rest } = size;
        next = withSize(next, id, {
            ...withoutLine(rest),
            ...(mine === 'sized' && { tidied: true }),
        });
    }
    return packRows(next, ctx);
};

/**
 * The cards of the row at `r` and of the rows after it, to the end of the
 * question its last card answers. They are packed together when that row loses
 * a card or a card of it takes another width.
 */
export const followers = (
    rows: string[][][],
    r: number,
    { turnOf }: Pick<TidyContext, 'turnOf'>,
): string[] => {
    const row = rows[r];
    if (!row) return [];
    const turn = turnOf(row.flat().at(-1) ?? '');
    const end =
        turn === undefined ? r : rows.findLastIndex((o) => holds(o, (id) => turnOf(id) === turn));
    return rows.slice(r, Math.max(r, end) + 1).flat(2);
};

/**
 * Makes room on each line the reader changed since `before`. A card that no
 * longer fits beside theirs keeps its place, and the line's other cards narrow,
 * down to their least widths. A card the reader resized keeps its width, and
 * one they moved narrows last. Cards that cannot fit even so run onto another
 * line. As the reader's card narrows again the others take back their widths.
 */
export const giveWay = (state: RowsState, ctx: TidyContext, before: RowsState): RowsState => {
    const { cols } = ctx;
    const widthOf = (id: string) => state.size[id].gave ?? state.size[id].w;
    let next = state;
    for (const row of state.rows) {
        const changed =
            !before.rows.some((o) => sameRow(o, row)) ||
            holds(row, (id) => state.size[id].w !== before.size[id]?.w);
        if (!changed || !isReaders(state, row)) continue;

        const least = (id: string, firm: boolean) => {
            const { mine } = state.size[id];
            const kept = mine === 'sized' || (firm && mine === 'moved');
            return kept ? widthOf(id) : Math.min(widthOf(id), cardOf(state, ctx, id).min);
        };
        const cellsOf = (line: string[][], firm: boolean): Cell[] =>
            line.map((cell) => {
                const max = Math.max(...cell.map(widthOf));
                const min = Math.max(...cell.map((id) => least(id, firm)));
                return { cards: cell.map((id) => cardOf(state, ctx, id)), start: max, min, max };
            });
        const fits = (cells: Cell[]) => lengthOf(cells.map((cell) => cell.min)) <= cols;

        const lines: string[][][] = [];
        for (const cell of row) {
            const line = lines.at(-1);
            if (line && fits(cellsOf([...line, cell], false))) line.push(cell);
            else lines.push([cell]);
        }
        for (const line of lines) {
            const firm = cellsOf(line, true);
            const cells = fits(firm) ? firm : cellsOf(line, false);
            const widths = shareOut(cells, cols - GAP * (cells.length - 1));
            line.forEach((cell, c) => {
                for (const id of cell) {
                    const own = widthOf(id);
                    const w = Math.min(own, widths[c]);
                    if (next.size[id].w !== w) next = setWidth(next, id, w);
                    const { gave, ...size } = next.size[id];
                    if (gave !== (w < own ? own : undefined))
                        next = withSize(next, id, w < own ? { ...size, gave: own } : size);
                }
            });
        }
    }
    return next;
};

// The cards that gave way keep the widths they gave way to, and are levelled to
// the reader's card once they have measured themselves.
const gaveWay = (state: RowsState): RowsState => {
    let next = state;
    for (const [id, { gave, ...size }] of Object.entries(state.size)) {
        if (gave !== undefined) next = withSize(next, id, { ...size, packed: true });
    }
    return next;
};

/**
 * Closes the lines a reader's change broke, once they let go. The line their
 * card stands on keeps its cards, which give way to it (giveWay). The cards it
 * pushed onto another line leave the row, and they and each row of `before`
 * that lost a card are packed again.
 */
export const settleRows = (
    changed: RowsState,
    ctx: TidyContext,
    before: RowsState = changed,
): RowsState => {
    const state = gaveWay(giveWay(changed, ctx, before));
    const loose: string[] = [];
    const rows = state.rows.flatMap((row) => {
        if (!isReaders(state, row)) return [row];
        const lines = drawnLines(state, row, ctx.cols);
        const pushed = lines.filter((line) => !isReaders(state, line));
        loose.push(...pushed.map((line) => line[0][0]));
        // The reader's lines of a row stay one row where nothing parts them.
        return pushed.length ? lines : [row];
    });
    const rowOf = (id: string) => rows.findIndex((row) => holds(row, (o) => o === id));
    for (const row of before.rows) {
        const [first, ...rest] = row.flat().filter((id) => state.size[id]);
        const at = first === undefined ? -1 : rowOf(first);
        if (rest.some((id) => rowOf(id) !== at)) {
            loose.push(...row.flat().filter((id) => state.size[id] && !state.size[id].mine));
        }
    }
    if (!loose.length) return state;
    const ids = new Set(loose.flatMap((id) => followers(rows, rowOf(id), ctx)));
    return packRows({ ...state, rows }, ctx, ids);
};

const holds = (row: string[][], test: (id: string) => boolean) =>
    row.some((cell) => cell.some(test));

/**
 * Hands each line with a card the reader moved or resized over to them. Its
 * other cards keep their sizes, and it is not levelled.
 */
export const releaseRows = (state: RowsState): RowsState => {
    let next = state;
    for (const row of state.rows) {
        if (!isReaders(state, row)) continue;
        for (const id of row.flat()) {
            const { packed, ...size } = next.size[id];
            if (packed) next = withSize(next, id, size);
        }
    }
    return next;
};

// Whether the packer laid the row as a line that ends at the view's edge.
const isFull = (state: RowsState, row: string[][], cols: number): boolean =>
    row.flat().every((id) => state.size[id].packed) &&
    lengthOf(row.map((cell) => Math.max(...cell.map((id) => state.size[id].w)))) === cols;

// The first cell of `run` for a line `height` tall. Small cards of one question
// stack until they reach it, and none is made where they cannot.
const besideOf = (run: Card[], height: number): Cell | null => {
    for (let count = 1; count <= (run[0].small ? smallRun(run) : 1); count++) {
        const cell = cellOf(run.slice(0, count));
        if (!cell) return null;
        if (count > 1 && bandOf(cell, cell.start).min > height) return null;
        if (height <= reachOf(cell, cell.start)) return cell;
    }
    return null;
};

// The new cells that fit on the reader's line `row` beside its cards, with the
// width of each. A line whose card the reader resized takes none, and one too
// tall for the small cards takes none of those.
const fitBeside = (state: RowsState, row: string[][], cards: Card[], cols: number): Line => {
    const none: Line = { cells: [], widths: [] };
    const sized = holds(row, (id) => state.size[id].mine === 'sized');
    if (sized || drawnLines(state, row, cols).length > 1) return none;
    const room =
        cols - lengthOf(row.map((cell) => Math.max(...cell.map((id) => state.size[id].w))));
    const height = standing(state, row);
    const cells: Cell[] = [];
    let used = 0;
    for (let i = 0; i < cards.length; i += cells.at(-1)?.cards.length ?? 1) {
        const cell = besideOf(cards.slice(i), height);
        if (!cell || used + GAP + cell.start > room) break;
        used += GAP + cell.start;
        cells.push(cell);
    }
    return cells.length ? { cells, widths: widthsFor(cells, room - GAP) ?? [] } : none;
};

/**
 * Puts one question's new cards on the board, unpacked, and names the cards
 * whose rows are then to be packed. They go after the question's last card, or
 * where it has none after the row of `anchor`, the card it was asked about, or
 * at the end. They join the row they follow while it is still filling. After a
 * line that is full they open a row, so its cards stay where they are. After a
 * reader's, those that fit beside its cards take the room there and its height,
 * and the rest open a row.
 */
export const insertCards = (
    state: RowsState,
    cards: readonly NewCard[],
    ctx: TidyContext,
    anchor?: string,
): { state: RowsState; joined: string[] } => {
    const fresh = cards.filter((card) => !state.size[card.id]);
    if (!fresh.length) return { state, joined: [] };
    const ids = new Set(fresh.map((card) => card.id));
    const turn = ctx.turnOf(fresh[0].id);
    const own = (id: string) => turn !== undefined && ctx.turnOf(id) === turn;
    const lastOwn = state.rows.findLastIndex((row) => holds(row, own));
    const asked =
        anchor === undefined
            ? -1
            : state.rows.findIndex((row) => holds(row, (id) => id === anchor));
    const host = lastOwn >= 0 ? lastOwn : asked >= 0 ? asked : state.rows.length - 1;
    const row = state.rows[host];
    const cells = fresh.map((card) => [card.id]);
    const size = { ...state.size };
    for (const { id, w, h } of fresh) size[id] = { w, h };
    const placed = { ...state, size };
    if (!row) return { state: { ...placed, rows: [...state.rows, cells] }, joined: [...ids] };
    if (isReaders(state, row)) {
        const line = fitBeside(
            state,
            row,
            fresh.map((card) => cardOf(placed, ctx, card.id)),
            ctx.cols,
        );
        const beside = line.cells.map((cell) => cell.cards.map((card) => card.id));
        const rest = cells.slice(beside.flat().length);
        const rows = state.rows.with(host, [...row, ...beside]);
        let next: RowsState = {
            ...placed,
            rows: rest.length ? rows.toSpliced(host + 1, 0, rest) : rows,
        };
        const height = standing(state, row);
        line.cells.forEach((cell, c) => {
            const bands = cell.cards.map((card) => card.bandAt(line.widths[c]));
            const heights = stackHeights(bands, Math.max(height, stackBand(bands).min));
            cell.cards.forEach(({ id }, k) => {
                next = setWidth(next, id, line.widths[c]);
                next = withSize(next, id, { ...next.size[id], packed: true, hold: heights[k] });
            });
        });
        return { state: next, joined: [...ids] };
    }
    const at = lastOwn >= 0 ? row.findLastIndex((cell) => cell.some(own)) + 1 : row.length;
    if (at === row.length && isFull(state, row, ctx.cols)) {
        return {
            state: { ...placed, rows: state.rows.toSpliced(host + 1, 0, cells) },
            joined: [...ids],
        };
    }
    const rows = state.rows.with(host, row.toSpliced(at, 0, ...cells));
    return { state: { ...state, size, rows }, joined: rows[host].flat() };
};

/**
 * Takes the cards of one question out of the rows and packs them as one run at
 * the place of the first of them in reading order. A card the reader sized
 * keeps its size.
 */
export const gather = (state: RowsState, ids: string[], ctx: TidyContext): RowsState => {
    const set = new Set(ids);
    const order = readingOrder(state.rows).filter((id) => set.has(id));
    if (!order.length) return state;

    const r = state.rows.findIndex((row) => holds(row, (id) => id === order[0]));
    const keepsHead = state.rows[r][0][0] !== order[0];
    const left = state.rows.map((row) =>
        row.map((cell) => cell.filter((id) => !set.has(id))).filter((cell) => cell.length),
    );
    const rows = left
        .toSpliced(
            keepsHead ? r + 1 : r,
            0,
            order.map((id) => [id]),
        )
        .filter((row) => row.length);
    const size = { ...state.size };
    for (const id of order) size[id] = withoutLine(size[id]);
    const sized = (id: string) => state.size[id].mine === 'sized';
    let next = packRows(
        { ...state, rows, size },
        { ...ctx, sizing: (id, w) => (sized(id) ? null : ctx.sizing(id, w)) },
        set,
    );
    // A line that holds a card the reader sized is not levelled, so its cards
    // stand at their own heights.
    for (const row of next.rows.filter((each) => holds(each, (id) => set.has(id) && sized(id)))) {
        for (const id of row.flat()) {
            next = withSize(next, id, sized(id) ? state.size[id] : withoutLine(next.size[id]));
        }
    }
    const thinned = state.rows.filter((row) => holds(row, (id) => set.has(id))).flat(2);
    return packRows(next, ctx, new Set(thinned.filter((id) => !set.has(id))));
};

// The heights packing may give a card at the width it was measured at. A shape
// card goes no lower than its `tidyMin`, so a table keeps every row it shows. A
// content card carries at most CONTENT_PAD rows over its need. A card that has
// not reported is fixed at its own height, whatever its line's.
const tidyBand = (size: CardSize): Band => {
    const { flex } = size;
    if (!flex) {
        const h = shownHeight(withoutLine(size));
        return { min: h, max: h, ideal: h };
    }
    if (size.shaped) {
        const min = Math.min(flex.max, Math.max(flex.min, flex.tidyMin ?? flex.min));
        return { min, max: flex.max, ideal: Math.min(flex.max, Math.max(min, flex.ideal)) };
    }
    const max = Math.min(flex.max, flex.min + CONTENT_PAD);
    return { min: flex.min, max, ideal: Math.min(max, Math.max(flex.min, flex.ideal)) };
};

// Each card's height on one line, from the cards' bands alone. A line of one
// cell has nothing to level against, so a card keeps a height inside its band
// and takes its ideal from outside it.
const rowTargets = (state: RowsState, row: string[][]): Map<string, number> => {
    const targets = new Map<string, number>();
    const theirs = row.filter((cell) => cell.some((id) => !state.size[id].packed));
    if (isReaders(state, row) && theirs.length < row.length) {
        const height = standing(state, theirs);
        for (const cell of row.filter((each) => !theirs.includes(each))) {
            const bands = cell.map((id) => tidyBand(state.size[id]));
            const heights = stackHeights(bands, Math.max(height, stackBand(bands).min));
            cell.forEach((id, k) => targets.set(id, heights[k]));
        }
        return targets;
    }
    const bands = row.map((cell) => cell.map((id) => tidyBand(state.size[id])));
    if (row.length === 1) {
        row[0].forEach((id, k) => {
            const { min, max, ideal } = bands[0][k];
            const h = shownHeight(state.size[id]);
            targets.set(id, h < min || h > max ? ideal : h);
        });
        return targets;
    }
    const height = lineHeight(bands.map(stackBand));
    row.forEach((cell, c) => {
        const heights = stackHeights(bands[c], height);
        cell.forEach((id, k) => targets.set(id, heights[k]));
    });
    return targets;
};

// Gives a card its height on its line. Within its band a shape card receives an
// ask and a content card a pad, and past it the slot is raised around the card.
const stand = (state: RowsState, id: string, h: number): RowsState => {
    const size = state.size[id];
    if (!size.flex) return state;
    // `level` is also an ask the card answered at another height (fit).
    if (size.hold === undefined && (h === shownHeight(size) || h === size.level)) return state;
    const next = setHeight(state, id, h);
    return shownHeight(next.size[id]) < h
        ? withSize(next, id, { ...next.size[id], level: h })
        : next;
};

/**
 * Evens the heights inside each row, or only the rows at the indexes given,
 * from each card's `flex` alone, so a levelled row levelled again is left as it
 * is. A card with no `flex` yet is left alone.
 */
export const levelRows = (state: RowsState, rows?: number[]): RowsState => {
    let next = state;
    for (const r of rows ?? state.rows.keys()) {
        for (const [id, h] of rowTargets(state, state.rows[r])) next = stand(next, id, h);
    }
    return next;
};

/**
 * The indexes of the rows to level: those the packer laid whose every card has
 * measured itself at its width. On the reader's line that is so of the cards
 * the packer put beside theirs, which alone are levelled.
 */
export const measuredRows = (state: RowsState): number[] =>
    state.rows.flatMap((row, r) =>
        row.flat().some((id) => state.size[id].packed) &&
        row.flat().every((id) => {
            const { packed, fitAt, w } = state.size[id];
            return packed ? fitAt === w : isReaders(state, row);
        })
            ? [r]
            : [],
    );

/**
 * Marks as the reader's each line of `ids` whose widths are neither those its
 * cards start at nor those the packer gives a line of that length. It is for a
 * save that does not hold the marks.
 */
export const claimSizedRows = (
    state: RowsState,
    ids: readonly string[],
    ctx: TidyContext,
    startsAt: (id: string) => readonly number[],
): RowsState => {
    const loaded = new Set(ids);
    let next = state;
    for (const row of state.rows) {
        if (!holds(row, (id) => loaded.has(id))) continue;
        const cells = row.map((cell) => cellOf(cell.map((id) => cardOf(state, ctx, id))));
        const widths = row.map((cell) => Math.max(...cell.map((id) => state.size[id].w)));
        const total = sum(widths);
        const known = cells.filter((cell) => cell !== null);
        const packed =
            known.length === row.length && shareOut(known, total).every((w, c) => w === widths[c]);
        const started = row
            .flat()
            .every((id) => startsAt(id).some((w) => Math.abs(w - state.size[id].w) <= SNAP));
        if (packed && known.length > 1) continue;
        if (started) continue;
        for (const id of row.flat()) next = withSize(next, id, { ...next.size[id], mine: 'sized' });
    }
    return next;
};
