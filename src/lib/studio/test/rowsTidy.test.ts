import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import {
    type CardSize,
    readingOrder,
    rectsOf,
    type RowsState,
    shownHeight,
} from '../../../components/organisms/Studio/canvas/rows.ts';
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
    key: { min: 18, max: 26 },
    note: { min: 10, max: 24 },
};
type Kind = keyof typeof RANGES;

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
    { kind: 'key', w: [18, 26], h: [8, 10] },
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

// The ids of each line a row wraps onto at `cols`.
function linesOf(state: RowsState, cols: number) {
    const { rects } = rectsOf(state, cols);
    return state.rows.flatMap((r) => {
        const tops = new Map<number, string[]>();
        for (const cell of r) {
            const top = rects[cell[0]].row;
            tops.set(top, [...(tops.get(top) ?? []), ...cell]);
        }
        return [...tops.values()];
    });
}

describe('tidyWidths over random boards', () => {
    for (const cols of [18, 43, 54, 63]) {
        test(`at ${cols} columns`, () => {
            for (let seed = 1; seed <= 80; seed++) {
                const { state, ctx } = randomBoard(seed * 100 + cols);
                const label = `seed ${seed}`;
                const tidied = tidyWidths(state, ctx(cols));
                assert.deepEqual(readingOrder(tidied.rows), readingOrder(state.rows), label);

                const rowOf = new Map(
                    tidied.rows.flatMap((r, i) => r.flat().map((id) => [id, i] as const)),
                );
                for (const line of linesOf(state, cols)) {
                    const at = new Set(line.map((id) => rowOf.get(id)));
                    assert.equal(at.size, 1, `${label}: line ${line.join(',')} split`);
                }

                assert.equal(tidyWidths(tidied, ctx(cols)), tidied, `${label}: idempotent`);
            }
        });
    }
});

describe('tidyWidths', () => {
    test('a wrapped row becomes one row per line', () => {
        const { state, ctx } = row(['a', 'line', 26, 18], ['b', 'line', 26, 18]);
        assert.deepEqual(tidyWidths(state, ctx(40)).rows, [[['a']], [['b']]]);
    });

    test('a changed width clears the pad and the ask', () => {
        const { state, ctx } = row(['a', 'key', 18, 9], ['b', 'key', 18, 9]);
        state.size.a = { ...state.size.a, pad: 2, h: 11 };
        state.size.b = { ...state.size.b, ask: 12 };
        const tidied = tidyWidths(state, ctx(41));
        assert.deepEqual(widths(tidied), [20, 20]);
        assert.equal(tidied.size.a.pad, undefined);
        assert.equal(tidied.size.b.ask, undefined);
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
    ];
    for (const { name, rows, cols, expect } of structures) {
        test(name, () => {
            const { state, ctx } = board(rows);
            assert.deepEqual(tidyWidths(state, ctx(cols)).rows, expect);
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
        const tidied = tidyWidths(state, ctx(80));
        assert.equal(tidied.size.n.w, tidied.size.t.w);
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
            const tidied = tidyWidths(state, ctx(cols));
            assert.deepEqual(widths(tidied), expected);
            if (expected.every((w, i) => w === specs[i][2])) assert.equal(tidied, state);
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
            const tidied = tidyWidths(state, ctx(cols));
            assert.deepEqual(tidied.rows, rows);
            assert.deepEqual(widths(tidied), expected);
        });
    }

    test('the squeeze never goes under a card minimum', () => {
        const { state, ctx } = board([[[['a', 'line', 17, 12]]], [[['b', 'line', 34, 18]]]]);
        const tidied = tidyWidths(state, ctx(47));
        assert.deepEqual(tidied.rows, [[['a'], ['b']]]);
        assert.deepEqual(widths(tidied), [16, 30]);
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
        const widened = tidyWidths(state, ctx(45));
        const resized = resizedCards(state, widened);
        assert.deepEqual(Object.keys(resized), ['a', 'b']);
        assert.deepEqual(resized, { a: widened.size.a.w, b: widened.size.b.w });
        assert.deepEqual(readyRows(widened, Object.keys(resized)), [1]);
        assert.deepEqual(readyRows(widened, []), [0, 1]);
        assert.deepEqual(resizedCards(widened, widened), {});
    });
});
