import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import {
    type CardSize,
    claim,
    fit,
    moveTo,
    readingOrder,
    rectsOf,
    restoreChoices,
    type RowsState,
    setWidth,
    shownHeight,
} from '../../../components/organisms/Studio/canvas/rows.ts';
import {
    type Band,
    clamp,
    GAP,
    KEY_NUMBER_START_W,
} from '../../../components/organisms/Studio/canvas/layout.ts';
import {
    gather,
    giveWay,
    insertCards,
    levelRows,
    measuredRows,
    packRows,
    releaseRows,
    settleRows,
    type TidyContext,
    tidyWidths,
} from '../../../components/organisms/Studio/canvas/rowsTidy.ts';

// Widths per kind, as `widthRange` gives them for a line chart, vertical
// bars with few categories, a table, a key number and a note.
const RANGES = {
    line: { min: 16, max: 38 },
    bars: { min: 16, max: 38 },
    table: { min: 16, max: 34 },
    key: { min: 12, max: 26 },
    note: { min: 10, max: 24 },
};
type Kind = keyof typeof RANGES;
// The narrowest width Tidy gives each kind, as `tidyFloor` gives it.
const floorOf = (kind: Kind) => (kind === 'key' ? KEY_NUMBER_START_W : RANGES[kind].min);

const WIDGET = {
    line: 'chart',
    bars: 'chart',
    table: 'table',
    key: 'key_number',
    note: 'text',
} as const;

// The heights a card takes at every width, about `h` rows.
const bandOf = (kind: Kind, h: number): Band => {
    if (kind === 'key') return { min: h, max: Math.max(13, h), ideal: h };
    if (kind === 'note') return { min: h, max: h + 3, ideal: h };
    if (kind === 'table') return { min: h, max: h + 10, ideal: h };
    return { min: Math.max(8, h - 4), max: h + 6, ideal: h };
};

// A card spec: [id, kind, start, h, w, turn]. The card starts at `start` cells,
// is estimated to need `h` rows at every width, and stands `w` wide, its start
// width when left out. It answers question 1 when `turn` is left out. A line
// chart narrower than its minimum is a sparkline.
type Spec = [id: string, kind: Kind, start: number, h: number, w?: number, turn?: number];

const contextFor = (specs: Spec[]) => {
    const by = new Map(specs.map((spec) => [spec[0], spec]));
    const of = (id: string) => by.get(id) ?? assert.fail(`no card ${id}`);
    return (cols: number): TidyContext => ({
        cols,
        kind: (id) => WIDGET[of(id)[1]],
        turnOf: (id) => of(id)[5] ?? 1,
        sizing: (id, w) => {
            const [, kind, start, h] = of(id);
            if (kind === 'line' && w < RANGES.line.min) return null;
            const { max } = RANGES[kind];
            return { start, min: floorOf(kind), max, bandAt: () => bandOf(kind, h) };
        },
    });
};

function board(rows: Spec[][][]): { state: RowsState; ctx: (cols: number) => TidyContext } {
    const order = rows.map((row) => row.map((cell) => cell.map(([id]) => id)));
    const size = Object.fromEntries(
        rows.flat(2).map(([id, , start, h, w = start]): [string, CardSize] => [id, { w, h }]),
    );
    return { state: { rows: order, size, drawn: {} }, ctx: contextFor(rows.flat(2)) };
}

// One row of single-card cells.
const row = (...specs: Spec[]) => board([specs.map((spec) => [spec])]);
const drawnRows = (state: RowsState, cols: number) =>
    new Set(Object.values(rectsOf(state, cols).rects).map(({ row: top }) => top)).size;
const widths = (state: RowsState) => readingOrder(state.rows).map((id) => state.size[id].w);

function seeded(seed: number) {
    let a = seed >>> 0;
    return () => {
        a = (a + 0x6d2b79f5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

// Each kind's start widths and heights. A width of 10 is a sparkline's.
const KINDS: { kind: Kind; w: [number, number]; h: [number, number] }[] = [
    { kind: 'line', w: [16, 34], h: [10, 20] },
    { kind: 'line', w: [10, 10], h: [5, 6] },
    { kind: 'bars', w: [16, 34], h: [10, 20] },
    { kind: 'table', w: [16, 34], h: [6, 16] },
    { kind: 'key', w: [14, 26], h: [8, 10] },
    { kind: 'note', w: [10, 24], h: [5, 8] },
];

function randomBoard(seed: number) {
    const random = seeded(seed);
    const between = ([lo, hi]: number[]) => lo + Math.floor(random() * (hi - lo + 1));
    let n = 0;
    const rows: Spec[][][] = Array.from({ length: between([1, 5]) }, () =>
        Array.from({ length: between([1, 4]) }, () =>
            Array.from({ length: random() < 0.2 ? 2 : 1 }, (): Spec => {
                const { kind, w, h } = KINDS[Math.floor(random() * KINDS.length)];
                // The reader may have sized the card since it started.
                return [`c${n++}`, kind, between(w), between(h), between(w)];
            }),
        ),
    );
    return board(rows);
}

// Tidies at `cols` and checks what holds on every board: reading order is
// kept, each row fits one line, each card stays between its narrowest width (85%
// of its start for a chart or table) and the widest its kind reads at, and a
// second press returns its input.
function tidied(state: RowsState, ctx: TidyContext, label = '') {
    const next = tidyWidths(state, ctx);
    assert.deepEqual(readingOrder(next.rows), readingOrder(state.rows), label);
    for (const r of next.rows) {
        const { rects } = rectsOf({ ...next, rows: [r] }, ctx.cols);
        const tops = r.map(([first]) => rects[first].row);
        assert.ok(
            tops.every((top) => top === 0),
            `${label}: row ${r.flat().join(',')} wraps`,
        );
    }
    for (const [id, { w }] of Object.entries(next.size)) {
        const sizing = ctx.sizing(id, state.size[id].w);
        if (!sizing) {
            assert.equal(w, state.size[id].w, `${label}: ${id} keeps its width`);
            continue;
        }
        const { start, min, max } = sizing;
        const small = ['key_number', 'text'].includes(ctx.kind(id));
        const least = small ? min : Math.max(min, 0.85 * start);
        assert.ok(w >= least, `${label}: ${id} at ${w} from ${start}`);
        assert.ok(w <= max, `${label}: ${id} at ${w} from ${start}`);
    }
    assert.equal(tidyWidths(next, ctx), next, `${label}: idempotent`);
    return next;
}

describe('tidyWidths over random boards', () => {
    for (const cols of [18, 43, 54, 63]) {
        test(`at ${cols} columns`, () => {
            for (let seed = 1; seed <= 80; seed++) {
                const { state, ctx } = randomBoard(seed * 100 + cols);
                tidied(state, ctx(cols), `seed ${seed}`);
            }
        });
    }
});

describe('tidyWidths', () => {
    const sizedByReader: { name: string; w: number }[] = [
        { name: 'widened', w: 26 },
        { name: 'narrowed', w: 12 },
    ];
    for (const { name, w } of sizedByReader) {
        test(`a key number the reader ${name} is sized from its start width`, () => {
            const { state, ctx } = board([[[['a', 'line', 22, 14]]], [[['k', 'key', 14, 9, w]]]]);
            const next = tidied(state, ctx(40));
            assert.deepEqual(next.rows, [[['a'], ['k']]]);
            assert.deepEqual(widths(next), [24, 15]);
        });
    }

    test('a changed width clears the pad and the ask', () => {
        const { state, ctx } = row(['a', 'key', 18, 9], ['b', 'key', 18, 9]);
        state.size.a = { ...state.size.a, pad: 2, h: 11 };
        state.size.b = { ...state.size.b, ask: 12 };
        const next = tidied(state, ctx(41));
        assert.deepEqual(widths(next), [20, 20]);
        assert.equal(next.size.a.pad, undefined);
        assert.equal(next.size.b.ask, undefined);
    });

    const structures: { name: string; rows: Spec[][][]; cols: number; expect: string[][][] }[] = [
        {
            name: 'a row that fits below a row with room merges into it',
            rows: [[[['a', 'key', 20, 9]]], [[['b', 'key', 20, 9]]]],
            cols: 54,
            expect: [[['a'], ['b']]],
        },
        {
            name: 'a row is split to fill the row above',
            rows: [
                [[['a', 'line', 22, 14]]],
                [[['b', 'line', 22, 14]], [['c', 'line', 22, 14]], [['d', 'line', 22, 14]]],
            ],
            cols: 46,
            expect: [
                [['a'], ['b']],
                [['c'], ['d']],
            ],
        },
        {
            name: 'small cards after a tall card stack beside it within the tallest it can be',
            rows: [[[['ch', 'line', 26, 24]], [['n1', 'note', 10, 9]], [['n2', 'note', 10, 9]]]],
            cols: 46,
            expect: [[['ch'], ['n1', 'n2']]],
        },
        {
            name: 'small cards stay apart where that line is the shorter',
            rows: [[[['ch', 'line', 26, 17]], [['n1', 'note', 10, 9]], [['n2', 'note', 10, 9]]]],
            cols: 54,
            expect: [[['ch'], ['n1'], ['n2']]],
        },
        {
            name: 'small cards before a tall card stack beside it when the line is full',
            rows: [[[['n1', 'note', 14, 8]], [['k', 'key', 14, 9]]], [[['ch', 'line', 26, 18]]]],
            cols: 46,
            expect: [[['n1', 'k'], ['ch']]],
        },
        {
            name: 'small cards after a tall card stack beside it when the line is full',
            rows: [[[['ch', 'line', 26, 18]]], [[['n1', 'note', 14, 8]], [['k', 'key', 14, 9]]]],
            cols: 46,
            expect: [[['ch'], ['n1', 'k']]],
        },
        {
            // 26 + 1 + 26 is 7 over 46; a 15% squeeze frees 3 per card.
            name: 'a row that wraps at the view width becomes a row for each line',
            rows: [[[['a', 'line', 26, 18]], [['b', 'line', 26, 18]]]],
            cols: 46,
            expect: [[['a']], [['b']]],
        },
        {
            name: 'a wrapped row stacks small cards beside the tall card on their line',
            rows: [
                [
                    [['ch', 'line', 30, 18]],
                    [['d', 'line', 30, 18]],
                    [['n1', 'note', 10, 8]],
                    [['n2', 'note', 10, 8]],
                ],
            ],
            cols: 44,
            expect: [[['ch']], [['d'], ['n1', 'n2']]],
        },
    ];
    for (const { name, rows, cols, expect } of structures) {
        test(name, () => {
            const { state, ctx } = board(rows);
            assert.deepEqual(tidied(state, ctx(cols)).rows, expect);
        });
    }

    test('a board tidied at a narrow view packs again at a wider one', () => {
        const { state, ctx } = row(['a', 'line', 26, 18], ['b', 'line', 26, 18]);
        const narrow = tidied(state, ctx(44));
        assert.deepEqual(narrow.rows, [[['a']], [['b']]]);
        assert.deepEqual(tidied(narrow, ctx(54)).rows, [[['a'], ['b']]]);
    });

    const wrapped: {
        name: string;
        cols: number;
        specs: Spec[];
        rows: string[][][];
        widths: number[];
    }[] = [
        {
            name: 'a wrapped row within the squeeze comes back onto one line',
            cols: 46,
            specs: [
                ['a', 'line', 24, 12],
                ['b', 'line', 24, 12],
            ],
            rows: [[['a'], ['b']]],
            widths: [23, 22],
        },
        {
            name: 'each line of a wrapped row ends flush on its own',
            cols: 44,
            specs: [
                ['a', 'line', 20, 12],
                ['b', 'line', 20, 12],
                ['c', 'line', 20, 12],
                ['d', 'line', 20, 12],
            ],
            rows: [
                [['a'], ['b']],
                [['c'], ['d']],
            ],
            widths: [22, 21, 22, 21],
        },
    ];
    for (const { name, cols, specs, rows, widths: expected } of wrapped) {
        test(name, () => {
            const { state, ctx } = row(...specs);
            const next = tidied(state, ctx(cols));
            assert.deepEqual(next.rows, rows);
            assert.deepEqual(widths(next), expected);
        });
    }

    test('the cards of a stack share its width within their maxima', () => {
        const { state, ctx } = board([
            [
                [['b', 'bars', 26, 20]],
                [
                    ['k', 'key', 18, 9],
                    ['n', 'note', 14, 6],
                ],
            ],
        ]);
        const next = tidied(state, ctx(46));
        assert.equal(next.size.n.w, next.size.k.w);
    });

    const justified: { name: string; cols: number; specs: Spec[]; widths: number[] }[] = [
        {
            name: 'a row ends flush, shared by the start widths',
            cols: 54,
            specs: [
                ['b', 'bars', 26, 17],
                ['n', 'note', 17, 10],
            ],
            widths: [32, 21],
        },
        {
            name: 'a row 14 cells short of 41 (34%) ends flush',
            cols: 55,
            specs: [
                ['a', 'line', 20, 12],
                ['b', 'line', 20, 12],
            ],
            widths: [27, 27],
        },
        {
            name: 'a row 16 cells short of 41 (39%) ends flush',
            cols: 57,
            specs: [
                ['a', 'line', 20, 12],
                ['b', 'line', 20, 12],
            ],
            widths: [28, 28],
        },
        {
            name: 'cards grow to their maxima where that ends the row flush',
            cols: 65,
            specs: [
                ['a', 'line', 16, 10],
                ['b', 'key', 24, 9],
            ],
            widths: [38, 26],
        },
        {
            name: 'a row the maxima cannot fill keeps its start widths',
            cols: 66,
            specs: [
                ['a', 'line', 16, 10],
                ['b', 'key', 24, 9],
            ],
            widths: [16, 24],
        },
        {
            name: 'a lone card is widened to the view',
            cols: 32,
            specs: [['a', 'line', 30, 19]],
            widths: [32],
        },
        {
            name: 'a sparkline keeps its width while its neighbours fill the row',
            cols: 54,
            specs: [
                ['sp', 'line', 10, 6],
                ['a', 'key', 18, 9],
                ['b', 'key', 18, 9],
            ],
            widths: [10, 21, 21],
        },
    ];
    for (const { name, cols, specs, widths: expected } of justified) {
        test(name, () => {
            const { state, ctx } = row(...specs);
            const next = tidied(state, ctx(cols));
            assert.deepEqual(widths(next), expected);
        });
    }

    const squeezes: { name: string; cols: number; rows: string[][][]; widths: number[] }[] = [
        {
            name: 'a row a little too wide merges, the squeeze shared by width',
            cols: 54,
            rows: [[['a'], ['b']]],
            widths: [27, 26],
        },
        {
            name: 'a row that needs more than a 15% squeeze does not merge',
            cols: 52,
            rows: [[['a']], [['b']]],
            widths: [30, 30],
        },
    ];
    for (const { name, cols, rows, widths: expected } of squeezes) {
        test(name, () => {
            const { state, ctx } = board([[[['a', 'line', 30, 17]]], [[['b', 'bars', 30, 18]]]]);
            const next = tidied(state, ctx(cols));
            assert.deepEqual(next.rows, rows);
            assert.deepEqual(widths(next), expected);
        });
    }

    test('the squeeze stops at 85% of a start width', () => {
        const { state, ctx } = board([[[['a', 'line', 17, 12]]], [[['b', 'line', 34, 18]]]]);
        const next = tidied(state, ctx(47));
        assert.deepEqual(next.rows, [[['a'], ['b']]]);
        assert.deepEqual(widths(next), [17, 29]);
    });
});

type Flexed = { w?: number; h: number; flex?: CardSize['flex']; shaped?: boolean; pad?: number };

function flexed(rows: string[][][], cards: Record<string, Flexed>): RowsState {
    const size = Object.fromEntries(
        Object.entries(cards).map(([id, { w = 20, ...rest }]) => [id, { w, ...rest }]),
    );
    return { rows, size, drawn: {} };
}

const chart = (h: number, min: number, max: number, ideal: number): Flexed => ({
    h,
    flex: { min, max, ideal },
    shaped: true,
});
// A content card: `need` rows of content with `pad` rows below.
const content = (need: number, max: number, pad = 0): Flexed => ({
    h: need + pad,
    flex: { min: need, max, ideal: need },
    shaped: false,
    ...(pad ? { pad } : {}),
});

// A table showing rows that need `need` cells, which Tidy keeps.
const table = (need: number, min: number, max: number): Flexed => ({
    h: need,
    flex: { min, max, ideal: need, tidyMin: need },
    shaped: true,
});

const shown = (state: RowsState) =>
    Object.fromEntries(Object.entries(state.size).map(([id, s]) => [id, shownHeight(s)]));

describe('levelRows', () => {
    const levelled: {
        name: string;
        rows: string[][][];
        cards: Record<string, Flexed>;
        heights: Record<string, number>;
    }[] = [
        {
            name: 'two charts meet at the lower median ideal inside their shared band',
            rows: [[['a'], ['b']]],
            cards: { a: chart(15, 12, 24, 15), b: chart(19, 10, 20, 19) },
            heights: { a: 15, b: 15 },
        },
        {
            name: 'a chart beside a stack of key numbers rises to the stack inside the band',
            rows: [[['ch'], ['k1', 'k2']]],
            cards: { ch: chart(15, 12, 24, 15), k1: content(9, 13), k2: content(9, 13) },
            heights: { ch: 19, k1: 9, k2: 9 },
        },
        {
            name: 'with no shared band the shorter card is raised to the tallest minimum',
            rows: [[['ch'], ['t']]],
            cards: { ch: chart(15, 12, 18, 15), t: content(20, 40) },
            heights: { ch: 20, t: 20 },
        },
        {
            name: 'a key number is raised past its pad to meet a chart',
            rows: [[['k'], ['ch']]],
            cards: { k: content(9, 14), ch: chart(16, 13, 20, 16) },
            heights: { k: 13, ch: 13 },
        },
        {
            name: 'a table keeps the rows it shows beside a chart of a lower ideal',
            rows: [[['t'], ['ch']]],
            cards: { t: table(23, 14, 68), ch: chart(14, 10, 30, 14) },
            heights: { t: 23, ch: 23 },
        },
        {
            name: 'a table keeps the rows it shows beside a key number',
            rows: [[['t'], ['k']]],
            cards: { t: table(23, 14, 68), k: content(9, 14) },
            heights: { t: 23, k: 23 },
        },
        {
            name: 'a stack shares the difference by each card’s room',
            rows: [[['ch'], ['a', 'b']]],
            cards: { ch: chart(25, 25, 40, 25), a: chart(10, 8, 16, 10), b: chart(10, 8, 12, 10) },
            heights: { ch: 25, a: 13, b: 11 },
        },
        {
            name: 'a lone card inside its range keeps its height',
            rows: [[['ch']]],
            cards: { ch: chart(22, 12, 24, 15) },
            heights: { ch: 22 },
        },
        {
            name: 'a lone content card padded past CONTENT_PAD returns to its need',
            rows: [[['k']]],
            cards: { k: content(9, 14, 5) },
            heights: { k: 9 },
        },
        {
            name: 'a card without flex is a fixed cell its row levels around',
            rows: [[['ch'], ['x']]],
            cards: { ch: chart(15, 12, 24, 15), x: { h: 20 } },
            heights: { ch: 20, x: 20 },
        },
    ];
    for (const { name, rows, cards, heights } of levelled) {
        test(name, () => {
            const state = flexed(rows, cards);
            const next = levelRows(state);
            assert.deepEqual(shown(next), heights);
            assert.equal(levelRows(next), next, 'levelling a levelled board changes nothing');
            for (const id of Object.keys(cards)) {
                if (heights[id] === shownHeight(state.size[id])) {
                    assert.equal(next.size[id], state.size[id], `${id} untouched`);
                }
            }
        });
    }

    test('a shape card gets an ask and a content card a pad', () => {
        const state = flexed([[['k'], ['ch']]], { k: content(9, 14), ch: chart(16, 13, 20, 16) });
        const next = levelRows(state);
        assert.equal(next.size.ch.ask, 13);
        assert.equal(next.size.ch.h, 16);
        assert.equal(next.size.k.pad, 4);
        assert.equal(next.size.k.ask, undefined);
    });

    test('targets come from flex, not from the heights cards show', () => {
        const cards = { ch: chart(15, 12, 24, 15), k1: content(9, 13), k2: content(9, 13) };
        const rows = [[['ch'], ['k1', 'k2']]];
        const a = flexed(rows, cards);
        const b = flexed(rows, {
            ch: { ...cards.ch, h: 24, flex: cards.ch.flex },
            k1: content(9, 13, 4),
            k2: content(9, 13, 2),
        });
        b.size.ch = { ...b.size.ch, ask: 22 };
        assert.deepEqual(shown(levelRows(a)), shown(levelRows(b)));
    });

    test('only the rows named are levelled', () => {
        const pair = { a: chart(15, 12, 24, 15), b: chart(19, 10, 20, 19) };
        const state = flexed(
            [
                [['a'], ['b']],
                [['c'], ['d']],
            ],
            { ...pair, c: pair.a, d: pair.b },
        );
        assert.deepEqual(shown(levelRows(state, [1])), { a: 15, b: 19, c: 15, d: 15 });
    });

    test('a board with nothing to level is returned as it is', () => {
        const state = flexed([[['a'], ['b']]], {
            a: chart(15, 12, 24, 15),
            b: chart(15, 10, 20, 19),
        });
        assert.equal(levelRows(state), state);
    });
});

// Each card's answer to the width it stands at, as the page sends it: its height
// there, or the height it was asked for.
const measured = (state: RowsState, ctx: TidyContext): RowsState => {
    let next = state;
    for (const [id, { w, ask, shaped: was, h }] of Object.entries(state.size)) {
        const flex = ctx.sizing(id, w)?.bandAt(w) ?? { min: h, max: h, ideal: h };
        const shaped = ctx.kind(id) === 'chart' || ctx.kind(id) === 'table';
        const rows =
            shaped && ask !== undefined
                ? clamp(ask, flex.min, flex.max)
                : shaped && was
                  ? h
                  : flex.ideal;
        next = fit(next, id, { rows, width: w, settled: true, shaped, flex, asked: ask });
    }
    return next;
};

const settledBoard = (state: RowsState, ctx: TidyContext): RowsState => {
    const reported = measured(state, ctx);
    return measured(levelRows(reported, measuredRows(reported)), ctx);
};

const land = (state: RowsState, specs: Spec[], ctx: TidyContext, anchor?: string): RowsState => {
    const cards = specs.map(([id, , w, h]) => ({ id, w, h }));
    const put = insertCards(state, cards, ctx, anchor);
    return settledBoard(packRows(put.state, ctx, new Set(put.joined)), ctx);
};

const EMPTY: RowsState = { rows: [], size: {}, drawn: {} };
const isMine = (state: RowsState, row: string[][]) => row.flat().some((id) => state.size[id].mine);

// Each line's right edge and the bottom of each of its cells.
const linesOf = (state: RowsState, cols: number) => {
    const { rects } = rectsOf(state, cols);
    return state.rows.map((r) => {
        const last = rects[r[r.length - 1][0]];
        return {
            right: last.col + last.w,
            bottoms: r.map((cell) => rects[cell[cell.length - 1]]).map(({ row, h }) => row + h),
        };
    });
};

describe('a question at a time', () => {
    // One key number, one line chart, then four key numbers.
    const session: Spec[][] = [
        [['s', 'key', 14, 11, 14, 1]],
        [['c', 'line', 22, 19, 22, 2]],
        ['k1', 'k2', 'k3', 'k4'].map((id, i): Spec => [id, 'key', 14, i === 2 ? 10 : 11, 14, 3]),
    ];
    for (const [cols, rows] of [
        [
            46,
            [
                [['s'], ['c']],
                [['k1'], ['k2']],
                [['k3'], ['k4']],
            ],
        ],
        [
            63,
            [
                [['s'], ['c']],
                [['k1'], ['k2'], ['k3'], ['k4']],
            ],
        ],
    ] as const) {
        test(`at ${cols} columns every line is full and level, and Tidy finds nothing`, () => {
            const ctx = contextFor(session.flat())(cols);
            const state = session.reduce((board, specs) => land(board, specs, ctx), EMPTY);
            assert.deepEqual(state.rows, rows);
            for (const { right, bottoms } of linesOf(state, cols)) {
                assert.equal(right, cols);
                assert.equal(new Set(bottoms).size, 1);
            }
            assert.equal(tidyWidths(state, ctx), state);
        });
    }

    test('new cards follow their question, or the card asked about, and leave the lines above', () => {
        const specs: Spec[] = [
            ['a', 'line', 22, 16, 22, 1],
            ['b', 'line', 22, 16, 22, 1],
            ['c', 'line', 22, 16, 22, 2],
            ['d', 'line', 22, 16, 22, 2],
            ['e', 'key', 14, 9, 14, 1],
            ['f', 'key', 14, 9, 14, 3],
        ];
        const ctx = contextFor(specs)(46);
        const two = land(land(EMPTY, specs.slice(0, 2), ctx), specs.slice(2, 4), ctx);
        assert.deepEqual(readingOrder(land(two, [specs[4]], ctx).rows), ['a', 'b', 'e', 'c', 'd']);
        const asked = land(two, [specs[5]], ctx, 'a');
        assert.deepEqual(readingOrder(asked.rows), ['a', 'b', 'f', 'c', 'd']);
    });

    // Key numbers before a chart whose least height is `chart` times its width.
    const besideChart = (
        keys: number,
        keyHeight: number,
        chart: number,
        { from, turn = 2, cols = 46 }: { from?: RowsState; turn?: number; cols?: number } = {},
    ) => {
        const specs: Spec[] = [
            ...Array.from({ length: keys }, (_, i): Spec => [`k${i}`, 'key', 14, keyHeight, 14, 1]),
            ['c', 'line', 22, 16, 22, turn],
        ];
        const ctx = contextFor(specs)(cols);
        const sizing: TidyContext['sizing'] = (id, w) => {
            const own = ctx.sizing(id, w);
            const least = (at: number) => Math.round(chart * at);
            return id === 'c' && own
                ? { ...own, bandAt: (at) => ({ min: least(at), max: 40, ideal: least(at) + 4 }) }
                : own;
        };
        return packRows(from ?? row(...specs).state, { ...ctx, sizing });
    };

    test('a key number is raised five rows at most, and the chart beside it narrows for that', () => {
        const next = besideChart(1, 10, 0.6);
        assert.deepEqual(next.rows, [[['k0'], ['c']]]);
        // At its share of the line the chart would stand 17 rows tall.
        assert.deepEqual(widths(next), [20, 25]);
        assert.deepEqual([next.size.k0.hold, next.size.c.hold], [15, 15]);

        // One row shorter than its placeholder, it is not left at that height.
        const shorter = besideChart(1, 9, 0.6, { from: next });
        assert.deepEqual(widths(shorter), [21, 24]);
        assert.equal(shorter.size.k0.hold, 14);
    });

    test('a key number at its widest beside a chart still too tall keeps its line at the start widths', () => {
        const next = besideChart(1, 9, 0.62, { cols: 53 });
        assert.deepEqual(next.rows, [[['k0'], ['c']]]);
        assert.deepEqual(widths(next), [14, 22]);
    });

    test('a key number is packed by the height it measured, at every width', () => {
        const specs: Spec[] = [
            ['k', 'key', 14, 8, 14, 1],
            ['c', 'line', 22, 18, 22, 2],
        ];
        const ctx = contextFor(specs)(46);
        const { state } = row(...specs);
        // It is estimated at 8 rows, too few for the chart's 14, and measures 10.
        assert.equal(packRows(state, ctx).rows.length, 2);
        const report = { rows: 10, width: 14, settled: true, shaped: false };
        const known = fit(state, 'k', { ...report, flex: bandOf('key', 10) });
        const next = packRows(known, ctx);
        assert.deepEqual(next.rows, [[['k'], ['c']]]);
        assert.ok(next.size.k.w > 14);
    });

    test('a key number is raised seven rows beside a chart of its own question, where five part them', () => {
        const pair = (chart: number, turn: number) => {
            const specs: Spec[] = [
                ['k', 'key', 14, 9, 14, 1],
                ['c', 'bars', 22, chart, 22, turn],
            ];
            return packRows(row(...specs).state, contextFor(specs)(46));
        };
        // A chart stands at least four rows under the height it is given.
        const together = pair(20, 1);
        assert.deepEqual(together.rows, [[['k'], ['c']]]);
        assert.equal(linesOf(together, 46)[0].right, 46);
        assert.deepEqual([together.size.k.hold, together.size.c.hold], [16, 16]);
        assert.equal(pair(20, 2).rows.length, 2, 'another question');
        assert.equal(pair(21, 1).rows.length, 2, 'eight rows');

        // Where five rows keep them together, five it is.
        assert.deepEqual(besideChart(1, 10, 0.6, { turn: 1 }), besideChart(1, 10, 0.6));
    });

    test('a key number too low at the width that shares the line keeps its start width there', () => {
        const specs: Spec[] = [
            ['k', 'key', 14, 9, 17, 1],
            ['c', 'bars', 22, 20, 28, 1],
        ];
        const plain = contextFor(specs)(46);
        // Its title takes one line from 18 cells, and by the estimate two at
        // 17, where the card measures one. It is a row short there of the
        // height that takes the chart's 16 rows.
        const ctx: TidyContext = {
            ...plain,
            sizing: (id, w) => {
                const sizing = plain.sizing(id, w)!;
                const bandAt = (at: number) => bandOf('key', at < 18 ? 9 : 8);
                return id === 'k' ? { ...sizing, bandAt } : sizing;
            },
        };
        const report = { rows: 8, width: 17, settled: true, shaped: false };
        const known = fit(row(...specs).state, 'k', { ...report, flex: bandOf('key', 8) });
        const next = packRows(known, ctx);
        assert.deepEqual(next.rows, [[['k'], ['c']]]);
        assert.deepEqual(widths(next), [14, 31]);
        assert.equal(next.size.k.hold, 16);
    });

    test('two key numbers stack beside the chart one of them cannot reach', () => {
        const next = besideChart(2, 9, 0.7);
        assert.deepEqual(next.rows, [[['k0', 'k1'], ['c']]]);
        assert.ok([next.size.k0, next.size.k1].every(({ hold }) => hold! <= 14));
    });

    test('a key number no width of the chart brings level takes a line that ends short', () => {
        const next = besideChart(1, 9, 1);
        assert.deepEqual(next.rows, [[['k0']], [['c']]]);
        assert.equal(next.size.k0.hold, 9);
    });

    test('a line whose cards came out unlike their placeholders stands when more follow', () => {
        // Two key numbers fit beside the chart guessed at, and not beside the
        // one drawn. They also ask for more width than was guessed.
        const guess: Spec[] = [
            ['k1', 'key', 14, 8],
            ['k2', 'key', 14, 8],
            ['c', 'bars', 22, 14],
        ];
        const drawn: Spec[] = [
            ['k1', 'key', 18, 10],
            ['k2', 'key', 18, 10],
            ['c', 'bars', 22, 12],
            ['d', 'line', 22, 16],
            ['e', 'line', 22, 16],
        ];
        const ctx = contextFor(drawn)(46);
        const { state, joined } = insertCards(
            EMPTY,
            guess.map(([id, , w, h]) => ({ id, w, h })),
            contextFor(guess)(46),
        );
        const held = packRows(state, contextFor(guess)(46), new Set(joined));
        const first = settledBoard(held, ctx);
        assert.deepEqual(first.rows, [[['k1', 'k2'], ['c']]]);
        assert.equal(tidyWidths(first, ctx), first);

        const next = drawn.slice(3).reduce((board, spec) => land(board, [spec], ctx), first);
        assert.deepEqual(next.rows, [
            [['k1', 'k2'], ['c']],
            [['d'], ['e']],
        ]);
        const [before, after] = [first, next].map((each) => rectsOf(each, 46).rects);
        for (const id of ['k1', 'k2', 'c']) assert.deepEqual(after[id], before[id]);
    });

    test('a question asked beside another keeps its cards on one line where they fit', () => {
        const charts = ['a', 'b'].map((id): Spec => [id, 'line', 22, 16, 22, 1]);
        const keys = ['k1', 'k2', 'k3', 'k4'].map((id): Spec => [id, 'key', 14, 9, 14, 2]);
        const rowsAt = (cols: number, specs: Spec[]) => {
            const { state, ctx } = row(...specs);
            return packRows(state, ctx(cols)).rows;
        };
        assert.deepEqual(rowsAt(46, [charts[0], ...keys.slice(0, 3)]), [
            [['a'], ['k1', 'k2', 'k3']],
        ]);
        assert.deepEqual(rowsAt(46, [...charts, ...keys]), [
            [['a'], ['b']],
            [['k1'], ['k2']],
            [['k3'], ['k4']],
        ]);
    });

    test('small cards of two questions do not share a stack', () => {
        const specs: Spec[] = [
            ['c', 'line', 30, 24, 30, 1],
            ['k1', 'key', 14, 9, 14, 1],
            ['k2', 'key', 14, 9, 14, 2],
        ];
        const ctx = contextFor(specs)(46);
        const one = land(EMPTY, specs, { ...ctx, turnOf: () => 1 });
        assert.deepEqual(one.rows, [[['c'], ['k1', 'k2']]]);
        assert.ok(tidyWidths(one, ctx).rows.every((r) => r.every((cell) => cell.length === 1)));
    });

    test('a line that cannot be filled lines up with a column edge above it', () => {
        const specs: Spec[] = [
            ['a', 'key', 15, 9, 15, 1],
            ['b', 'line', 30, 16, 30, 1],
            ['c', 'key', 14, 9, 14, 2],
        ];
        const ctx = contextFor(specs)(46);
        const next = land(land(EMPTY, specs.slice(0, 2), ctx), [specs[2]], ctx);
        assert.deepEqual(next.rows, [[['a'], ['b']], [['c']]]);
        assert.equal(next.size.c.w, next.size.a.w);
    });

    test('lining up with an edge above raises no key number past its limit', () => {
        const specs: Spec[] = [
            ['t', 'table', 24, 20, 24, 1],
            ['b', 'line', 36, 20, 36, 1],
            ['c', 'line', 22, 16, 22, 2],
            ['k', 'key', 14, 9, 14, 3],
        ];
        const cols = 61;
        const ctx = contextFor(specs)(cols);
        // The chart's least height is 14 rows at 22 cells and 15 at 24, where
        // the table above it ends.
        const least = (w: number) => Math.round(7 + w / 3);
        const sizing: TidyContext['sizing'] = (id, w) => {
            const own = ctx.sizing(id, w);
            return id === 'c' && own
                ? { ...own, bandAt: (at) => ({ min: least(at), max: 40, ideal: least(at) + 4 }) }
                : own;
        };
        const tall = { ...ctx, sizing };
        const next = land(land(EMPTY, specs.slice(0, 2), tall), specs.slice(2), tall);
        assert.deepEqual(next.rows, [
            [['t'], ['b']],
            [['c'], ['k']],
        ]);
        assert.deepEqual(widths(next), [24, 36, 22, 14]);
        assert.equal(shownHeight(next.size.k), 14);
    });

    test('a line is levelled once its last card has measured itself', () => {
        const specs: Spec[] = [
            ['k', 'key', 14, 9],
            ['c', 'line', 30, 16],
        ];
        const ctx = contextFor(specs)(46);
        const { state, joined } = insertCards(
            EMPTY,
            specs.map(([id, , w, h]) => ({ id, w, h })),
            ctx,
        );
        const packed = packRows(state, ctx, new Set(joined));
        const { w } = packed.size.k;
        const flex = bandOf('key', 9);
        const half = fit(packed, 'k', { rows: 9, width: w, settled: true, shaped: false, flex });
        assert.deepEqual(measuredRows(half), []);
        assert.equal(shownHeight(half.size.k), shownHeight(packed.size.k));
        assert.deepEqual(measuredRows(measured(packed, ctx)), [0]);
    });
});

describe("the reader's line", () => {
    const specs: Spec[] = [
        ['a', 'line', 22, 16, 22, 1],
        ['b', 'line', 22, 16, 22, 1],
        ['c', 'line', 22, 16, 22, 1],
        ['d', 'line', 22, 16, 22, 1],
        ['k', 'key', 14, 9, 14, 2],
    ];
    const ctx = contextFor(specs)(46);
    const start = land(EMPTY, specs.slice(0, 4), ctx);

    test('a drop keeps the line the card went to and packs the cards it pushed off', () => {
        const dropped = moveTo(start, 'd', { type: 'cell', row: 0, index: 1 });
        const next = settleRows(dropped, ctx, start);
        assert.deepEqual(next.rows, [
            [['a'], ['d']],
            [['b'], ['c']],
        ]);
        assert.deepEqual(next.size.a, start.size.a);
        assert.equal(linesOf(next, 46)[1].right, 46);
    });

    describe('its other cards give way', () => {
        // A line of these, whose cards are packed, and what its first card is
        // widened by.
        const widen = (line: Spec[], cols: number, by: number[]) => {
            const context = contextFor(line)(cols);
            const packed = land(EMPTY, line, context);
            assert.equal(packed.rows.length, 1);
            const [id] = line[0];
            const { w } = packed.size[id];
            const steps = by.map((more) => w + more);
            const states = steps.reduce<RowsState[]>((all, to) => {
                const before = all.at(-1) ?? packed;
                const sized = releaseRows(claim(setWidth(before, id, to), id, 'sized'));
                return [...all, measured(giveWay(sized, context, before), context)];
            }, []);
            const last = states.at(-1)!;
            const after = settledBoard(settleRows(last, context), context);
            return { packed, states, after };
        };
        const pair: Spec[] = [
            ['a', 'line', 22, 16, 22, 1],
            ['b', 'line', 22, 16, 22, 1],
        ];

        test('as the reader widens a card, and take their widths back as it narrows', () => {
            const { packed, states, after } = widen(pair, 46, [2, 4, 1, 0]);
            assert.deepEqual(widths(packed), [23, 22]);
            assert.deepEqual(states.map(widths), [
                [25, 20],
                [27, 22],
                [24, 21],
                [23, 22],
            ]);
            // Least width 19, which 27 cells leave no room for.
            assert.deepEqual(
                states.map((state) => drawnRows(state, 46)),
                [1, 2, 1, 1],
            );
            assert.ok(Object.values(after.size).every((size) => size.gave === undefined));
        });

        test('and stay on the line, level with the card, once they let go', () => {
            const keys: Spec[] = [
                ['a', 'key', 14, 12, 14, 1],
                ['b', 'key', 14, 9, 14, 1],
            ];
            const { after } = widen(keys, 46, [6]);
            assert.deepEqual(after.rows, [[['a'], ['b']]]);
            assert.deepEqual(widths(after), [29, 16]);
            assert.equal(after.size.a.mine, 'sized');
            assert.equal(new Set(linesOf(after, 46)[0].bottoms).size, 1);
        });

        test('and the last goes to a new line only where they cannot fit', () => {
            const keys = ['k1', 'k2', 'k3'].map((id): Spec => [id, 'key', 14, 9, 14, 1]);
            const { packed, after } = widen(keys, 54, [8]);
            assert.deepEqual(widths(packed), [18, 17, 17]);
            assert.deepEqual(after.rows, [[['k1'], ['k2']], [['k3']]]);
            assert.equal(after.size.k1.w, 26);
        });

        test('to a card dropped on a full line', () => {
            const line: Spec[] = [
                ['a', 'line', 22, 16, 22, 1],
                ['b', 'line', 22, 16, 22, 1],
                ['k', 'key', 14, 13, 14, 2],
            ];
            const context = contextFor(line)(54);
            const packed = land(land(EMPTY, line.slice(0, 2), context), [line[2]], context);
            assert.deepEqual(packed.rows, [[['a'], ['b']], [['k']]]);
            const dropped = moveTo(packed, 'k', { type: 'cell', row: 0, index: 1 });
            const next = settledBoard(settleRows(dropped, context, packed), context);
            assert.deepEqual(next.rows, [[['a'], ['k'], ['b']]]);
            assert.deepEqual(widths(next), [19, 14, 19]);
        });

        test('before a card the reader moved there earlier does', () => {
            const line: Spec[] = [
                ['a', 'line', 22, 16, 22, 1],
                ['b', 'line', 22, 16, 22, 1],
                ['c', 'line', 22, 16, 22, 1],
            ];
            const context = contextFor(line)(63);
            const { state } = row(...line);
            const held = claim(claim(state, 'b', 'moved'), 'a', 'sized');
            const next = (by: number) =>
                widths(giveWay(setWidth(held, 'a', 22 + by), context, held));
            assert.deepEqual(next(-3), [19, 22, 20]);
            assert.deepEqual(next(-1), [21, 20, 20]);
        });
    });

    describe('new cards beside a moved card', () => {
        const moved = settleRows(moveTo(start, 'a', { type: 'row', index: 2 }), ctx, start);
        const keys = (...heights: number[]) =>
            heights.map((h, i): Spec => [`k${i}`, 'key', 14, h, 14, 2]);
        const beside = (cards: Spec[]) => land(moved, cards, contextFor([...specs, ...cards])(46));

        test('stand at the height of its line where they fit', () => {
            for (const cards of [keys(12), keys(7, 7)]) {
                const next = beside(cards);
                assert.deepEqual(next.rows.at(-1), [['a'], cards.map(([id]) => id)]);
                assert.deepEqual(next.size.a, moved.size.a);
                const { right, bottoms } = linesOf(next, 46)[next.rows.length - 1];
                assert.equal(right, 46);
                assert.equal(new Set(bottoms).size, 1);
            }
        });

        test('open a row where its line is too tall for them', () => {
            assert.deepEqual(beside(keys(9)).rows.at(-1), [['k0']]);
        });
    });

    test('Tidy packs it with the rest', () => {
        const moved = settleRows(moveTo(start, 'a', { type: 'row', index: 2 }), ctx, start);
        const next = tidyWidths(moved, ctx);
        assert.deepEqual(next.rows, [
            [['b'], ['c']],
            [['d'], ['a']],
        ]);
        assert.ok(next.rows.every((r) => !isMine(next, r)));
    });
});

test('gather brings a question together, keeps a size the reader set, and packs what it left', () => {
    const specs: Spec[] = [
        ['a', 'line', 22, 16, 22, 1],
        ['b', 'line', 22, 16, 22, 2],
        ['c', 'line', 22, 16, 22, 2],
        ['d', 'line', 22, 16, 30, 1],
    ];
    const { state, ctx } = board([
        [[specs[0]], [specs[1]]],
        [[specs[2]], [specs[3]]],
    ]);
    state.size.d = { ...state.size.d, mine: 'sized' };
    const next = gather(state, ['a', 'd'], ctx(63));
    assert.deepEqual(readingOrder(next.rows), ['a', 'd', 'b', 'c']);
    assert.deepEqual(next.size.d, state.size.d);
});

// Random questions, with the reader moving or widening a card now and then.
describe('over random questions', () => {
    for (const cols of [46, 54, 63]) {
        test(`at ${cols} columns`, () => {
            for (let seed = 1; seed <= 60; seed++) {
                const play = () => {
                    const random = seeded(seed * 100 + cols);
                    const between = ([lo, hi]: number[]) =>
                        lo + Math.floor(random() * (hi - lo + 1));
                    let n = 0;
                    const turns = Array.from({ length: 5 }, (_, t) =>
                        Array.from({ length: between([1, 5]) }, (): Spec => {
                            const { kind, w, h } = KINDS[Math.floor(random() * KINDS.length)];
                            const start = Math.max(between(w), floorOf(kind));
                            return [`c${n++}`, kind, start, between(h), start, t + 1];
                        }),
                    );
                    const ctx = contextFor(turns.flat())(cols);
                    let state = EMPTY;
                    for (const [t, cards] of turns.entries()) {
                        const label = `seed ${seed}, question ${t + 1}`;
                        // A question may be answered in two parts, with another's
                        // cards landing between them.
                        const late = t > 1 && random() < 0.3 ? 1 : t + 1;
                        const landing = cards.map((spec): Spec => {
                            spec[5] = late;
                            return spec;
                        });
                        const before = state;
                        state = land(state, landing, ctx);

                        const ids = new Set(landing.map(([id]) => id));
                        assert.deepEqual(
                            readingOrder(state.rows).filter((id) => !ids.has(id)),
                            readingOrder(before.rows),
                            `${label}: reading order`,
                        );
                        const joined = readingOrder(state.rows).findIndex((id) => ids.has(id));
                        const prior = readingOrder(state.rows)[joined - 1];
                        const at = before.rows.findIndex((r) => r.flat().includes(prior));
                        assert.deepEqual(
                            state.rows.slice(0, Math.max(0, at)),
                            before.rows.slice(0, Math.max(0, at)),
                            `${label}: lines above`,
                        );
                        for (const [r, line] of before.rows.entries()) {
                            if (r < at || isMine(before, line)) {
                                for (const id of line.flat()) {
                                    assert.deepEqual(state.size[id], before.size[id], label);
                                }
                            }
                        }
                        const lines = linesOf(state, cols);
                        for (const [r, line] of state.rows.entries()) {
                            if (isMine(state, line)) continue;
                            const { right, bottoms } = lines[r];
                            assert.ok(right <= cols, `${label}: line ${r} ends at ${right}`);
                            assert.equal(new Set(bottoms).size, 1, `${label}: line ${r} is level`);
                            for (const cell of line.filter(
                                ([id]) => ctx.kind(id) === 'key_number',
                            )) {
                                const needs = cell.map((id) => ctx.sizing(id, 14)!.bandAt(14).min);
                                const total = (heights: number[]) =>
                                    heights.reduce((a, b) => a + b, 0);
                                const pair =
                                    line.length === 2 &&
                                    line.flat().length === 2 &&
                                    line.some(([id]) => ctx.kind(id) === 'chart') &&
                                    new Set(line.flat().map(ctx.turnOf)).size === 1;
                                assert.ok(
                                    total(cell.map((id) => shownHeight(state.size[id]))) <=
                                        total(needs) + (pair ? 7 : 5) * cell.length,
                                    `${label}: line ${r} stretches a key number`,
                                );
                            }
                            const most = line.map((cell) =>
                                Math.min(
                                    ...cell.map(
                                        (id) => ctx.sizing(id, state.size[id].w)?.max ?? 10,
                                    ),
                                ),
                            );
                            const reach = most.reduce((sum, w) => sum + w + GAP, -GAP);
                            if (line.length > 1 && reach >= cols) {
                                assert.equal(right, cols, `${label}: line ${r} is full`);
                            }
                        }

                        if (random() < 0.3) {
                            const id = `c${Math.floor(random() * Object.keys(state.size).length)}`;
                            const row = Math.floor(random() * state.rows.length);
                            const changed =
                                random() < 0.5
                                    ? moveTo(state, id, { type: 'row', index: row })
                                    : setWidth(state, id, state.size[id].w + 3);
                            const mine = changed.size[id].mine ?? 'sized';
                            const size = { ...changed.size, [id]: { ...changed.size[id], mine } };
                            state = settledBoard(settleRows({ ...changed, size }, ctx, state), ctx);
                        }
                    }
                    // Undo after Tidy puts back every card as it was drawn.
                    const tidy = settledBoard(tidyWidths(state, ctx), ctx);
                    assert.deepEqual(
                        rectsOf(measured(restoreChoices(tidy, state), ctx), cols),
                        rectsOf(state, cols),
                        `seed ${seed}: undo`,
                    );
                    return state;
                };
                assert.deepEqual(play(), play(), `seed ${seed}: the same cards, the same board`);
            }
        });
    }
});
