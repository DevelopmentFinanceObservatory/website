import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import {
    type CardSize,
    readingOrder,
    rectsOf,
    type RowsState,
    shownHeight,
} from '../../../components/organisms/Studio/canvas/rows.ts';
import { KEY_NUMBER_ONE_LINE_W } from '../../../components/organisms/Studio/canvas/layout.ts';
import {
    levelRows,
    readyRows,
    resizedCards,
    type TidyContext,
    tidyWidths,
} from '../../../components/organisms/Studio/canvas/rowsTidy.ts';

// Widths per kind, as `widthRange` gives them for a line chart, vertical
// bars with few categories, a table, a key number and a note.
const RANGES = {
    line: { min: 16, max: 34 },
    bars: { min: 16, max: 34 },
    table: { min: 16, max: 34 },
    key: { min: 12, max: 26 },
    note: { min: 10, max: 24 },
};
type Kind = keyof typeof RANGES;
// The narrowest width Tidy squeezes each kind to, as `tidyFloor` gives it.
const floorOf = (kind: Kind) => (kind === 'key' ? KEY_NUMBER_ONE_LINE_W : RANGES[kind].min);

// A card spec: [id, kind, w, h]. A line chart narrower than its minimum is a
// sparkline.
type Spec = [string, Kind, number, number];

function board(rows: Spec[][][]): { state: RowsState; ctx: (cols: number) => TidyContext } {
    const kinds: Record<string, Kind> = {};
    const size: Record<string, CardSize> = {};
    const order = rows.map((row) =>
        row.map((cell) =>
            cell.map(([id, kind, w, h]) => {
                kinds[id] = kind;
                size[id] = { w, h };
                return id;
            }),
        ),
    );
    const state: RowsState = { rows: order, size, drawn: {} };
    const ctx = (cols: number): TidyContext => ({
        cols,
        widthRange: (id) => RANGES[kinds[id]],
        floor: (id) => floorOf(kinds[id]),
        small: (id) => kinds[id] === 'key' || kinds[id] === 'note',
        sparkline: (id) => kinds[id] === 'line' && state.size[id].w < RANGES.line.min,
    });
    return { state, ctx };
}

// One row of single-card cells.
const row = (...specs: Spec[]) => board([specs.map((spec) => [spec])]);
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

const KINDS: { kind: Kind; w: [number, number]; h: [number, number] }[] = [
    { kind: 'line', w: [16, 34], h: [10, 20] },
    { kind: 'line', w: [10, 10], h: [5, 6] },
    { kind: 'bars', w: [16, 34], h: [10, 20] },
    { kind: 'table', w: [16, 34], h: [6, 16] },
    { kind: 'key', w: [12, 26], h: [8, 10] },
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
                return [`c${n++}`, kind, between(w), between(h)];
            }),
        ),
    );
    return board(rows);
}

// Tidies at `cols` and checks what holds on every board: reading order is
// kept, the cards of each row share a row after (rows only merge whole),
// and a second press returns its input.
function tidied(state: RowsState, ctx: TidyContext, label = '') {
    const next = tidyWidths(state, ctx);
    assert.deepEqual(readingOrder(next.rows), readingOrder(state.rows), label);
    const rowOf = new Map(next.rows.flatMap((r, i) => r.flat().map((id) => [id, i] as const)));
    for (const r of state.rows) {
        const at = new Set(r.flat().map((id) => rowOf.get(id)));
        assert.equal(at.size, 1, `${label}: row ${r.flat().join(',')} regrouped`);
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
    test('a key number the reader narrowed keeps its width', () => {
        // The key number would have to take 13 cells for the rows to merge.
        const { state, ctx } = board([[[['a', 'line', 16, 10]]], [[['k', 'key', 14, 9]]]]);
        const next = tidied(state, ctx(30));
        assert.equal(next.size.k.w, 14);
        assert.equal(next.rows.length, 2);
    });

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
            name: 'a row that does not wholly fit is not split to fill the row above',
            rows: [[[['a', 'key', 20, 9]]], [[['b', 'key', 20, 9]], [['c', 'key', 20, 9]]]],
            cols: 54,
            expect: [[['a']], [['b'], ['c']]],
        },
        {
            name: 'small cards after a tall card fold into a stack within its height plus one row',
            rows: [[[['ch', 'line', 26, 18]], [['n1', 'note', 10, 9]], [['n2', 'note', 10, 9]]]],
            cols: 54,
            expect: [[['ch'], ['n1', 'n2']]],
        },
        {
            name: 'small cards taller together than the tall card plus one row stay apart',
            rows: [[[['ch', 'line', 26, 17]], [['n1', 'note', 10, 9]], [['n2', 'note', 10, 9]]]],
            cols: 54,
            expect: [[['ch'], ['n1'], ['n2']]],
        },
        {
            name: 'small cards with no tall card before them stay separate cells',
            rows: [[[['n1', 'note', 10, 9]], [['n2', 'note', 10, 9]], [['ch', 'line', 26, 18]]]],
            cols: 54,
            expect: [[['n1'], ['n2'], ['ch']]],
        },
        {
            // 26 + 1 + 26 is 7 over 46; a 15% squeeze frees 3 per card.
            name: 'a row that wraps at the view width stays one row',
            rows: [[[['a', 'line', 26, 18]], [['b', 'line', 26, 18]]]],
            cols: 46,
            expect: [[['a'], ['b']]],
        },
        {
            name: 'a wrapped row folds small cards only beside a tall card on their line',
            rows: [
                [
                    [['ch', 'line', 30, 18]],
                    [['d', 'line', 30, 18]],
                    [['n1', 'note', 10, 8]],
                    [['n2', 'note', 10, 8]],
                ],
            ],
            cols: 44,
            expect: [[['ch'], ['d'], ['n1'], ['n2']]],
        },
    ];
    for (const { name, rows, cols, expect } of structures) {
        test(name, () => {
            const { state, ctx } = board(rows);
            assert.deepEqual(tidied(state, ctx(cols)).rows, expect);
        });
    }

    test('a row tidied while it wraps draws side by side at a wider view', () => {
        const { state, ctx } = row(['a', 'line', 26, 18], ['b', 'line', 26, 18]);
        const next = tidied(state, ctx(46));
        assert.equal(next, state);
        const { rects } = rectsOf(next, 54);
        assert.equal(rects.a.row, rects.b.row);
        assert.equal(rects.b.col, 27);
    });

    const wrapped: { name: string; cols: number; specs: Spec[]; widths: number[] }[] = [
        {
            name: 'a wrapped row within the squeeze comes back onto one line',
            cols: 46,
            specs: [
                ['a', 'line', 24, 12],
                ['b', 'line', 24, 12],
            ],
            widths: [22, 23],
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
            widths: [22, 21, 22, 21],
        },
    ];
    for (const { name, cols, specs, widths: expected } of wrapped) {
        test(name, () => {
            const { state, ctx } = row(...specs);
            const next = tidied(state, ctx(cols));
            assert.deepEqual(next.rows, [specs.map(([id]) => [id])]);
            assert.deepEqual(widths(next), expected);
        });
    }

    test('the cards of a stack share its width within their maxima', () => {
        const { state, ctx } = board([
            [
                [['b', 'bars', 26, 20]],
                [
                    ['t', 'table', 22, 12],
                    ['n', 'note', 14, 6],
                ],
            ],
        ]);
        const next = tidied(state, ctx(80));
        assert.equal(next.size.n.w, next.size.t.w);
    });

    const justified: { name: string; cols: number; specs: Spec[]; widths: number[] }[] = [
        {
            name: 'a row within 35% ends flush, shared by width with the largest remainder first',
            cols: 54,
            specs: [
                ['b', 'bars', 26, 17],
                ['n', 'note', 17, 6],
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
            name: 'a row 16 cells short of 41 (39%) is left as it is',
            cols: 57,
            specs: [
                ['a', 'line', 20, 12],
                ['b', 'line', 20, 12],
            ],
            widths: [20, 20],
        },
        {
            name: 'growth stops at 150% and at the maximum, and a row they can fill ends flush',
            cols: 51,
            specs: [
                ['a', 'line', 16, 10],
                ['b', 'key', 24, 9],
            ],
            widths: [24, 26],
        },
        {
            name: 'a row 150% and the maximum cannot fill is left as it is',
            cols: 52,
            specs: [
                ['a', 'line', 16, 10],
                ['b', 'key', 24, 9],
            ],
            widths: [16, 24],
        },
        {
            name: 'a one-cell row is not widened',
            cols: 32,
            specs: [['a', 'line', 30, 19]],
            widths: [30],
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
            if (expected.every((w, i) => w === specs[i][2])) assert.equal(next, state);
        });
    }

    const squeezes: { name: string; cols: number; rows: string[][][]; widths: number[] }[] = [
        {
            name: 'a row a little too wide merges, the squeeze shared by width',
            cols: 54,
            rows: [[['a'], ['b']]],
            widths: [26, 27],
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

    test('the squeeze never goes under a card minimum', () => {
        const { state, ctx } = board([[[['a', 'line', 17, 12]]], [[['b', 'line', 34, 18]]]]);
        const next = tidied(state, ctx(47));
        assert.deepEqual(next.rows, [[['a'], ['b']]]);
        assert.deepEqual(widths(next), [16, 30]);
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
        cols?: number;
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
            name: 'with no shared band each cell goes as near the tallest minimum as its maximum allows',
            rows: [[['ch'], ['t']]],
            cards: { ch: chart(15, 12, 18, 15), t: content(20, 40) },
            heights: { ch: 18, t: 20 },
        },
        {
            name: 'a key number pads by CONTENT_PAD rows and no further to meet a chart',
            rows: [[['k'], ['ch']]],
            cards: { k: content(9, 14), ch: chart(16, 13, 20, 16) },
            heights: { k: 12, ch: 13 },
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
            heights: { t: 23, k: 12 },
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
        {
            name: 'a row that wraps is levelled line by line',
            rows: [[['a'], ['b'], ['c']]],
            cards: { a: chart(15, 12, 24, 15), b: chart(19, 10, 20, 19), c: chart(22, 12, 24, 15) },
            heights: { a: 15, b: 15, c: 22 },
            cols: 41,
        },
    ];
    for (const { name, rows, cards, heights, cols } of levelled) {
        test(name, () => {
            const state = flexed(rows, cards);
            const next = levelRows(state, undefined, cols);
            assert.deepEqual(shown(next), heights);
            assert.equal(
                levelRows(next, undefined, cols),
                next,
                'levelling a levelled board changes nothing',
            );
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
        assert.equal(next.size.k.pad, 3);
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

describe('the two-step run', () => {
    test('step two waits on the cards step one resized, row by row', () => {
        const { state, ctx } = board([
            [[['a', 'line', 20, 10]], [['b', 'line', 20, 10]]],
            [[['k', 'key', 18, 9]]],
        ]);
        const widened = tidied(state, ctx(45));
        const resized = resizedCards(state, widened);
        assert.deepEqual(Object.keys(resized), ['a', 'b']);
        assert.deepEqual(resized, { a: widened.size.a.w, b: widened.size.b.w });
        assert.deepEqual(readyRows(widened, Object.keys(resized)), [1]);
        assert.deepEqual(readyRows(widened, []), [0, 1]);
        assert.deepEqual(resizedCards(widened, widened), {});
    });
});
