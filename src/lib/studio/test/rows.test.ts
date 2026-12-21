import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { GAP, type Rect } from '../../../components/organisms/Studio/canvas/layout.ts';
import {
    type ArriveContext,
    type ArrivingCard,
    arrive,
    type Column,
    columnTarget,
    dragTarget,
    type DropTarget,
    emptyRows,
    type FitReport,
    fit,
    gather,
    moveTo,
    originOf,
    readingOrder,
    rectsOf,
    remove,
    rename,
    replaceOutline,
    restoreChoices,
    rowsFromOrder,
    rowsFromRects,
    type RowsState,
    saveOf,
    setHeight,
    setWidth,
    shownHeight,
    step,
} from '../../../components/organisms/Studio/canvas/rows.ts';
import { levelRows, tidyWidths } from '../../../components/organisms/Studio/canvas/rowsTidy.ts';

import {
    RECORDED_CARDS,
    RECORDED_LAYOUT,
    STAGGERED_CARDS,
    STAGGERED_LAYOUT,
} from './fixtures/rows-recorded-board.ts';

const TURNS: Record<string, number> = {
    chart: 1,
    s1: 1,
    s2: 1,
    bars: 1,
    note: 1,
    t2a: 2,
    t2b: 2,
};
const SMALL = new Set(['s1', 's2', 'note', 't2b']);

const ctxAt = (cols: number): ArriveContext => ({
    cols,
    turnOf: (id) => TURNS[id],
    small: (id) => SMALL.has(id) || id.startsWith('k'),
});
const ctx = ctxAt(54);

const MIXED: ArrivingCard[] = [
    { id: 'chart', turn: 1, w: 26, h: 18, small: false },
    { id: 's1', turn: 1, w: 17, h: 8, small: true },
    { id: 's2', turn: 1, w: 17, h: 8, small: true },
    { id: 'bars', turn: 1, w: 26, h: 14, small: false },
    { id: 'note', turn: 1, w: 17, h: 6, small: true },
    { id: 't2a', turn: 2, w: 26, h: 12, small: false },
    { id: 't2b', turn: 2, w: 17, h: 9, small: true },
];
const MIXED_ROWS = [
    [['chart'], ['s1', 's2']],
    [['bars'], ['note']],
    [['t2a'], ['t2b']],
];

// A chart, a stack of two key numbers beside it, a row of a chart and a
// note, and a second turn's table and key number.
const mixed = () => arrive(emptyRows(), MIXED, ctx);

// Seven cards: a chart above three rows of two key numbers, the last pair
// staggered by a row.
const SEVEN_CARDS = ['drc', 'peak', 'low', 'avg', 'change', 'avgProj', 'peakProj'].map((id) => ({
    id,
    small: id !== 'drc',
}));
const SEVEN_LAYOUT: Record<string, Rect> = {
    drc: { col: 2, row: 0, w: 22, h: 18 },
    peak: { col: 1, row: 20, w: 20, h: 9 },
    low: { col: 22, row: 20, w: 20, h: 9 },
    avg: { col: 1, row: 30, w: 20, h: 10 },
    change: { col: 22, row: 30, w: 20, h: 9 },
    avgProj: { col: 22, row: 40, w: 20, h: 10 },
    peakProj: { col: 1, row: 41, w: 20, h: 10 },
};
const seven = () => rowsFromRects(SEVEN_CARDS, SEVEN_LAYOUT);

const report = (rows: number, over: Partial<FitReport> = {}): FitReport => ({
    rows,
    width: 26,
    settled: true,
    shaped: true,
    flex: { min: 10, max: 20, ideal: 15 },
    ...over,
});

function assertSpaced(rects: Record<string, Rect>, label: string) {
    const list = Object.entries(rects);
    for (let i = 0; i < list.length; i++) {
        for (let j = i + 1; j < list.length; j++) {
            const [ia, a] = list[i];
            const [ib, b] = list[j];
            const apart =
                a.col + a.w + GAP <= b.col ||
                b.col + b.w + GAP <= a.col ||
                a.row + a.h + GAP <= b.row ||
                b.row + b.h + GAP <= a.row;
            assert.ok(apart, `${label}: ${ia} ${JSON.stringify(a)} and ${ib} ${JSON.stringify(b)}`);
        }
    }
}

function assertInside(rects: Record<string, Rect>, cols: number, label: string) {
    for (const [id, r] of Object.entries(rects)) {
        assert.ok(r.col >= 0 && r.col + r.w <= cols, `${label}: ${id} ${JSON.stringify(r)}`);
    }
}

describe('rowsFromRects', () => {
    const boards: {
        name: string;
        cards: { id: string; small: boolean }[];
        rects: Record<string, Rect>;
        rows: string[][][];
    }[] = [
        {
            name: 'the captured seven-card board reads as a chart and three rows of two',
            cards: SEVEN_CARDS,
            rects: SEVEN_LAYOUT,
            rows: [
                [['drc']],
                [['peak'], ['low']],
                [['avg'], ['change']],
                [['peakProj'], ['avgProj']],
            ],
        },
        {
            name: 'key numbers stacked beside a taller chart stay one stack beside it',
            cards: [
                { id: 'a', small: false },
                { id: 'kb', small: true },
                { id: 'kc', small: true },
            ],
            rects: {
                a: { col: 0, row: 0, w: 22, h: 14 },
                kb: { col: 23, row: 0, w: 20, h: 9 },
                kc: { col: 23, row: 10, w: 20, h: 9 },
            },
            rows: [[['a'], ['kb', 'kc']]],
        },
        {
            name: 'two columns of staggered charts keep their side-by-side pairs',
            cards: ['a', 'b', 'c', 'd'].map((id) => ({ id, small: false })),
            rects: {
                a: { col: 0, row: 0, w: 26, h: 18 },
                b: { col: 27, row: 0, w: 26, h: 14 },
                c: { col: 0, row: 19, w: 26, h: 16 },
                d: { col: 27, row: 15, w: 26, h: 18 },
            },
            rows: [
                [['a'], ['b']],
                [['c'], ['d']],
            ],
        },
        {
            name: 'a recorded board keeps the chart beside the table and stacks the key numbers beside the ranking',
            cards: RECORDED_CARDS,
            rects: RECORDED_LAYOUT,
            rows: [
                [['a'], ['b']],
                [['c', 'e', 'f'], ['d']],
            ],
        },
        {
            name: 'a recorded ranking set lower than the first key number sits beside the stack',
            cards: STAGGERED_CARDS,
            rects: STAGGERED_LAYOUT,
            rows: [
                [['a'], ['b']],
                [['c', 'e'], ['d']],
                [['g'], ['h']],
            ],
        },
        {
            // `x` sorts between `t1` and `t2` and overlaps `t1` by less than
            // half, so a test against the last row alone splits `t1` and `t2`.
            name: 'a card that starts a row between two side-by-side cards does not split them',
            cards: [
                { id: 't1', small: false },
                { id: 'x', small: true },
                { id: 't2', small: false },
            ],
            rects: {
                t1: { col: 0, row: 0, w: 22, h: 30 },
                x: { col: 46, row: 17, w: 14, h: 30 },
                t2: { col: 23, row: 18, w: 22, h: 24 },
            },
            rows: [[['t1'], ['t2'], ['x']]],
        },
        {
            // Generated legacy board (seed 5, 58 columns). `c3` joins the first
            // row through `c0` and sits beside `c2`, so it takes its own cell
            // although its columns overlap the wide `c1`.
            name: 'a card beside a stacked card takes its own cell',
            cards: [
                { id: 'c0', small: false },
                { id: 'c1', small: false },
                { id: 'c2', small: true },
                { id: 'c3', small: true },
                { id: 'c4', small: true },
                { id: 'c5', small: false },
                { id: 'c6', small: false },
            ],
            rects: {
                c0: { col: 0, row: 0, w: 22, h: 14 },
                c1: { col: 23, row: 0, w: 28, h: 9 },
                c2: { col: 23, row: 10, w: 18, h: 10 },
                c3: { col: 42, row: 10, w: 14, h: 6 },
                c4: { col: 0, row: 15, w: 14, h: 7 },
                c5: { col: 15, row: 21, w: 18, h: 14 },
                c6: { col: 0, row: 36, w: 26, h: 14 },
            },
            rows: [[['c0', 'c4'], ['c1', 'c2'], ['c3']], [['c5']], [['c6']]],
        },
        {
            name: 'a card without a rect is left for arrival',
            cards: [
                { id: 'a', small: false },
                { id: 'late', small: true },
            ],
            rects: { a: { col: 4, row: 3, w: 26, h: 18 } },
            rows: [[['a']]],
        },
    ];
    for (const { name, cards, rects, rows } of boards) {
        test(name, () => {
            const state = rowsFromRects(cards, rects);
            assert.deepEqual(state.rows, rows);
            assertSpaced(rectsOf(state, 54).rects, name);
        });
    }

    test('stored sizes load as held heights', () => {
        assert.deepEqual(seven().size.avg, { w: 20, h: 10, saved: 10 });
    });
});

// The legacy placement rule scans left to right, top to bottom, for the first
// free spot that keeps GAP cells between cards.
const tooClose = (a: Rect, b: Rect) =>
    !(
        a.col >= b.col + b.w + GAP ||
        b.col >= a.col + a.w + GAP ||
        a.row >= b.row + b.h + GAP ||
        b.row >= a.row + a.h + GAP
    );

function firstFree(w: number, h: number, taken: Rect[], cols: number): Rect {
    for (let row = 0; ; row++) {
        for (let col = 0; col <= Math.max(0, cols - w); col++) {
            const rect = { col, row, w, h };
            if (!taken.some((other) => tooClose(rect, other))) return rect;
        }
    }
}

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

const LEGACY_KINDS = [
    { small: false, w: [22, 30], h: [12, 20] }, // chart
    { small: false, w: [16, 30], h: [8, 16] }, // table
    { small: true, w: [18, 20], h: [8, 10] }, // key number
    { small: true, w: [14, 14], h: [5, 8] }, // note
];

function legacyBoard(seed: number, cols: number) {
    const random = seeded(seed);
    const between = ([lo, hi]: number[]) => lo + Math.floor(random() * (hi - lo + 1));
    const cards: { id: string; small: boolean }[] = [];
    const rects: Record<string, Rect> = {};
    const count = between([3, 12]);
    for (let i = 0; i < count; i++) {
        const kind = LEGACY_KINDS[Math.floor(random() * LEGACY_KINDS.length)];
        const id = `c${i}`;
        rects[id] = firstFree(between(kind.w), between(kind.h), Object.values(rects), cols);
        cards.push({ id, small: kind.small });
    }
    return { cards, rects };
}

test('legacy boards keep side-by-side neighbours in one row and keep reading order', () => {
    let pairs = 0;
    let staggered = 0;
    for (let cols = 43; cols <= 63; cols++) {
        for (let seed = 1; seed <= 60; seed++) {
            const { cards, rects } = legacyBoard(seed * 1000 + cols, cols);
            const state = rowsFromRects(cards, rects);
            const rowOf = new Map<string, number>();
            state.rows.forEach((row, r) => row.flat().forEach((id) => rowOf.set(id, r)));
            const label = `seed ${seed} cols ${cols}`;

            const sorted = Object.keys(rects).toSorted(
                (p, q) => rects[p].row - rects[q].row || rects[p].col - rects[q].col,
            );
            const indices = sorted.map((id) => rowOf.get(id) ?? -1);
            assert.deepEqual(
                indices,
                indices.toSorted((p, q) => p - q),
                label,
            );

            // A cell is a stack, so no two cards of one cell sit side by side.
            for (const cell of state.rows.flat()) {
                for (const a of cell) {
                    for (const b of cell) {
                        if (a >= b) continue;
                        const [ra, rb] = [rects[a], rects[b]];
                        const shared =
                            Math.min(ra.row + ra.h, rb.row + rb.h) - Math.max(ra.row, rb.row);
                        assert.ok(shared < Math.min(ra.h, rb.h) / 2, `${label}: ${a} ${b} stack`);
                    }
                }
            }

            // Each card's side neighbours to its right: column-disjoint,
            // overlapping by at least half the shorter, with no card between
            // them across the rows they share.
            const right = new Map<string, string[]>(sorted.map((id) => [id, []]));
            const left = new Map<string, string[]>(sorted.map((id) => [id, []]));
            for (const a of sorted) {
                for (const b of sorted) {
                    const ra = rects[a];
                    const rb = rects[b];
                    if (rb.col < ra.col + ra.w) continue;
                    const top = Math.max(ra.row, rb.row);
                    const bottom = Math.min(ra.row + ra.h, rb.row + rb.h);
                    if (bottom - top < Math.min(ra.h, rb.h) / 2) continue;
                    const between = Object.values(rects).some(
                        (rc) =>
                            rc.col >= ra.col + ra.w &&
                            rc.col + rc.w <= rb.col &&
                            rc.row < bottom &&
                            rc.row + rc.h > top,
                    );
                    if (between) continue;
                    right.get(a)?.push(b);
                    left.get(b)?.push(a);
                }
            }
            // A pair counts when each is the other's only neighbour on that
            // side. A card beside two cards of different rows (a tall card
            // reaching into the next row) cannot share a row with both.
            for (const a of sorted) {
                const [b, ...more] = right.get(a) ?? [];
                if (!b || more.length || left.get(b)?.length !== 1) continue;
                pairs++;
                if (rects[a].row !== rects[b].row) staggered++;
                assert.equal(rowOf.get(a), rowOf.get(b), `${label}: ${a} and ${b}`);
            }
        }
    }
    assert.ok(pairs > 500, `only ${pairs} neighbour pairs generated`);
    assert.ok(staggered > 500, `only ${staggered} staggered pairs generated`);
});

describe('rowsFromOrder and saveOf', () => {
    test('rows round-trip through the saved order and layout', () => {
        const moved = moveTo(mixed(), 'note', { type: 'stack', row: 0, cell: 0, index: 1 });
        for (const [name, state] of [
            ['mixed', mixed()],
            ['seven', seven()],
            ['moved', moved],
        ] as const) {
            const saved = saveOf(state, 54);
            const ids = Object.keys(state.size);
            const again = rowsFromOrder(ids, saved.order, saved.layout);
            assert.deepEqual(again.rows, state.rows, name);
            assert.deepEqual(rectsOf(again, 54), rectsOf(state, 54), name);
            assertSpaced(saved.layout, name);
        }
    });

    test('a layout saved by the rows engine reads back into the same rows', () => {
        for (const state of [mixed(), seven()]) {
            const cards = Object.keys(state.size).map((id) => ({ id, small: ctx.small(id) }));
            assert.deepEqual(rowsFromRects(cards, saveOf(state, 54).layout).rows, state.rows);
        }
    });

    test('ids no longer on the board drop out and ids the order lacks are left out', () => {
        const sizes = { a: { w: 20, h: 9 }, b: { w: 20, h: 9 }, c: { w: 20, h: 9 } };
        const state = rowsFromOrder(
            ['a', 'c', 'new'],
            [[['a', 'gone'], ['b']], [['c', 'a']]],
            sizes,
        );
        assert.deepEqual(state.rows, [[['a']], [['c']]]);
        assert.deepEqual(Object.keys(state.size), ['a', 'c']);
    });

    test('a card wider than the view saves its own width alone on its line', () => {
        const state = arrive(
            emptyRows(),
            [
                { id: 'wide', turn: 5, w: 34, h: 20, small: false },
                { id: 'k1', turn: 5, w: 18, h: 9, small: true },
            ],
            ctxAt(54),
        );
        const { layout } = saveOf(state, 30);
        assert.deepEqual(layout.wide, { col: 0, row: 0, w: 34, h: 20 });
        assert.deepEqual(layout.k1, { col: 0, row: 21, w: 18, h: 9 });
    });
});

describe('rectsOf', () => {
    test('rows wrap at narrow widths, keep membership and hold every card inside', () => {
        const state = mixed();
        const before = structuredClone(state);
        for (const cols of [54, 40, 18]) {
            const { rects } = rectsOf(state, cols);
            assertInside(rects, cols, `cols ${cols}`);
            assertSpaced(rects, `cols ${cols}`);
        }
        assert.deepEqual(state, before);
        const narrow = rectsOf(state, 18).rects;
        assert.ok(narrow.s1.row > narrow.chart.row + narrow.chart.h, 'the stack wraps below');
    });

    test('the sheet is as tall as the rows', () => {
        assert.equal(rectsOf(mixed(), 54).height, 18 + 1 + 14 + 1 + 12);
        assert.equal(rectsOf(emptyRows(), 54).height, 0);
    });

    test('one column puts each card on a line of its own in reading order and leaves the rows', () => {
        // Two 10-cell sparklines and their gap fill 21 columns, then a chart
        // with two key numbers stacked beside it.
        const state = arrive(
            emptyRows(),
            [
                { id: 'a', turn: 1, w: 10, h: 7, small: false },
                { id: 'b', turn: 1, w: 10, h: 7, small: false },
                { id: 'chart', turn: 2, w: 26, h: 18, small: false },
                { id: 'k1', turn: 2, w: 17, h: 8, small: true },
                { id: 'k2', turn: 2, w: 17, h: 8, small: true },
            ],
            ctxAt(46),
        );
        assert.deepEqual(state.rows, [
            [['a'], ['b']],
            [['chart'], ['k1', 'k2']],
        ]);
        const before = structuredClone(state);
        const saved = saveOf(state, 21);
        assert.equal(rectsOf(state, 21).rects.b.row, 0, 'wrapping by width shares the line');

        const { rects, height } = rectsOf(state, 21, { column: true });
        const lines = Object.entries(rects).toSorted(([, p], [, q]) => p.row - q.row);
        assert.deepEqual(
            lines.map(([id]) => id),
            ['a', 'b', 'chart', 'k1', 'k2'],
        );
        lines.forEach(([id, rect], i) => {
            assert.equal(rect.col, 0, id);
            assert.equal(rect.w, Math.min(state.size[id].w, 21), id);
            const above = lines[i - 1]?.[1];
            if (above) assert.equal(rect.row, above.row + above.h + GAP, id);
        });
        assert.equal(height, 7 + 1 + 7 + 1 + 18 + 1 + 8 + 1 + 8);
        assert.deepEqual(state, before);
        assert.deepEqual(saveOf(state, 21), saved);
    });

    test('a card named to fill the column takes its width, and the height it last reported there', () => {
        const state = rowsFromOrder(['spark', 'k1', 'k2'], [[['spark'], ['k1'], ['k2']]], {
            spark: { w: 10, h: 7 },
            k1: { w: 14, h: 10 },
            k2: { w: 14, h: 10 },
        });
        const column = (id: string) => id !== 'spark';
        const report = (width: number, rows: number) => ({
            rows,
            width,
            settled: true,
            shaped: false,
            flex: { min: rows, max: 13, ideal: rows },
        });
        const saved = saveOf(state, 21);
        // `k1` reported at the column's width, and `k2` at another column's.
        const drawn = fit(fit(state, 'k1', report(21, 8)), 'k2', report(19, 9));
        const { rects } = rectsOf(drawn, 21, { column });
        assert.deepEqual(rects.spark, { col: 0, row: 0, w: 10, h: 7 });
        assert.deepEqual(rects.k1, { col: 0, row: 8, w: 21, h: 8 });
        assert.deepEqual(rects.k2, { col: 0, row: 17, w: 21, h: 10 });
        assert.deepEqual(saveOf(drawn, 21), saved);
    });
});

describe('arrive', () => {
    test('a batch fills rows, stacks small cards beside a tall one, and starts a turn at the end', () => {
        assert.deepEqual(mixed().rows, MIXED_ROWS);
    });

    test('cards arriving one at a time land as a batch does', () => {
        const streamed = MIXED.reduce((state, card) => arrive(state, [card], ctx), emptyRows());
        assert.deepEqual(streamed.rows, MIXED_ROWS);
    });

    const arrivals: { name: string; card: ArrivingCard; rows: string[][][] }[] = [
        {
            name: 'a card of an earlier turn that does not fit takes a row after its turn',
            card: { id: 'x', turn: 1, w: 17, h: 8, small: true },
            rows: MIXED_ROWS.toSpliced(2, 0, [['x']]),
        },
        {
            name: 'a card with no turn takes a new row at the end',
            card: { id: 'mine', w: 10, h: 6, small: true },
            rows: [...MIXED_ROWS, [['mine']]],
        },
        {
            name: 'a card already on the board is skipped',
            card: { id: 'chart', turn: 3, w: 10, h: 6, small: false },
            rows: MIXED_ROWS,
        },
    ];
    for (const { name, card, rows } of arrivals) {
        test(name, () => {
            const state = arrive(mixed(), [card], ctx);
            assert.deepEqual(state.rows, rows);
            assertSpaced(rectsOf(state, 54).rects, name);
        });
    }
});

describe('arrive with an anchor', () => {
    // A third turn asked about `bars`, the first card of the second row.
    const ASKED: ArrivingCard[] = [
        { id: 'a3', turn: 3, w: 26, h: 12, small: false },
        { id: 'b3', turn: 3, w: 26, h: 12, small: false },
    ];
    const rowOf = (state: RowsState, id: string) =>
        state.rows.findIndex((row) => row.some((cell) => cell.includes(id)));
    // At 54 cells a second 26-cell card fits beside a lone anchor.
    const beside = (state: RowsState, id: string) => {
        const row = rowOf(state, id);
        return state.rows.toSpliced(row, 1, [...state.rows[row], ['a3']], [['b3']]);
    };
    const after = (state: RowsState, id: string) =>
        state.rows.toSpliced(rowOf(state, id) + 1, 0, [['a3'], ['b3']]);

    const boards: { name: string; board: () => RowsState; rows: (s: RowsState) => string[][][] }[] =
        [
            {
                name: 'a turn with no card on the board starts after its anchor row when that is full',
                board: mixed,
                rows: (s) => after(s, 'bars'),
            },
            {
                name: 'a moved anchor is followed to its new row, and the answer stands beside it',
                board: () => moveTo(mixed(), 'bars', { type: 'row', index: 0 }),
                rows: (s) => beside(s, 'bars'),
            },
            {
                name: 'an anchor gone from the board gives the end',
                board: () => remove(mixed(), 'bars'),
                rows: (s) => [...s.rows, [['a3'], ['b3']]],
            },
        ];
    for (const { name, board, rows } of boards) {
        test(name, () => {
            const state = board();
            const landed = arrive(state, ASKED, ctx, { 3: 'bars' });
            assert.deepEqual(landed.rows, rows(state));
            assertSpaced(rectsOf(landed, 54).rects, name);
        });
    }

    test('no anchor gives the end', () => {
        assert.deepEqual(arrive(mixed(), ASKED, ctx).rows, [...MIXED_ROWS, [['a3'], ['b3']]]);
        assert.deepEqual(arrive(mixed(), ASKED, ctx, { 2: 'bars' }).rows, [
            ...MIXED_ROWS,
            [['a3'], ['b3']],
        ]);
    });

    test('a turn with a card on the board ignores its anchor', () => {
        const card: ArrivingCard = { id: 'x2', turn: 2, w: 10, h: 6, small: false };
        assert.deepEqual(
            arrive(mixed(), [card], ctx, { 2: 'chart' }).rows,
            arrive(mixed(), [card], ctx).rows,
        );
        assert.equal(rowOf(arrive(mixed(), [card], ctx, { 2: 'chart' }), 'x2'), 3);
    });

    test('a placeholder as the first member takes the anchor place, and so does the next one after it leaves', () => {
        const turnOf = (id: string) => (id.startsWith('coming:') ? 3 : TURNS[id]);
        const local: ArriveContext = { ...ctx, turnOf };
        const anchors = { 3: 'bars' };
        const outline: ArrivingCard = { id: 'coming:p', turn: 3, w: 22, h: 10, small: false };
        const waiting = arrive(mixed(), [outline], local, anchors);
        assert.equal(rowOf(waiting, 'coming:p'), rowOf(waiting, 'bars') + 1);

        // The card that follows the outline joins its row, so the anchor
        // gives nothing more.
        const joined = arrive(waiting, [{ ...ASKED[0] }], local, anchors);
        assert.equal(rowOf(joined, 'a3'), rowOf(joined, 'coming:p'));

        // A waiting outline leaves before the running one arrives. The turn has
        // no member for that moment and starts after its anchor again.
        const running = arrive(
            remove(waiting, 'coming:p'),
            [{ ...outline, id: 'coming:q' }],
            local,
            anchors,
        );
        assert.deepEqual(
            running.rows,
            waiting.rows.map((row) =>
                row.map((cell) => cell.map((id) => (id === 'coming:p' ? 'coming:q' : id))),
            ),
        );
    });
});

describe('fitting a line', () => {
    // A card that may take other widths. Its area is fixed, so wider is shorter.
    const sized = (
        id: string,
        turn: number,
        w: number,
        h: number,
        widest: number,
    ): ArrivingCard => {
        const small = id.startsWith('k');
        return {
            id,
            turn,
            w,
            h,
            small,
            sizing: {
                min: small ? w : Math.ceil(0.85 * w),
                max: Math.max(w, widest),
                heightAt: (at) => Math.ceil((w * h) / at),
            },
        };
    };
    const key = (id: string, turn: number, h = 8) => sized(id, turn, 14, h, 18);
    const chart = (id: string, turn: number, h = 18, w = 22) => sized(id, turn, w, h, 30);
    // A chart that cannot go under its start width.
    const unshrinking = (id: string, turn: number, w: number): ArrivingCard => {
        const card = chart(id, turn, 18, w);
        return { ...card, sizing: { ...card.sizing!, min: w } };
    };
    // A chart whose height follows its width.
    const growing = (id: string, turn: number): ArrivingCard => {
        const card = chart(id, turn, 22);
        return { ...card, sizing: { ...card.sizing!, heightAt: (at) => at } };
    };
    const contextOf = (cards: ArrivingCard[], cols: number): ArriveContext => {
        const byId = new Map(cards.map((card) => [card.id, card]));
        return {
            cols,
            turnOf: (id) => byId.get(id)?.turn,
            small: (id) => !!byId.get(id)?.small,
            widths: (id) => {
                const card = byId.get(id);
                return card?.sizing && { start: card.w, max: card.sizing.max };
            },
        };
    };
    const place = (
        cards: ArrivingCard[],
        cols: number,
        { anchors, change }: { anchors?: Record<number, string>; change?: typeof arrive } = {},
    ) => {
        const ctxOf = contextOf(cards, cols);
        const before = arrive(emptyRows(), cards.slice(0, -1), ctxOf, anchors);
        return arrive(change ? change(before, [], ctxOf) : before, cards.slice(-1), ctxOf, anchors);
    };
    const widen =
        (id: string, w: number): typeof arrive =>
        (state) =>
            setWidth(state, id, w);

    // The last card of `cards` arrives on a board of the others.
    const lines: {
        name: string;
        cards: ArrivingCard[];
        cols?: number;
        anchors?: Record<number, string>;
        change?: typeof arrive;
        rows: string[][][];
        size: { w: number; h: number };
    }[] = [
        {
            name: 'a chart squeezes into a line short of its start width',
            cards: [chart('c1', 1, 18, 25), chart('c2', 2)],
            rows: [[['c1'], ['c2']]],
            size: { w: 20, h: 20 },
        },
        {
            name: 'a chart that cannot squeeze enough opens a row at its start width',
            cards: [chart('c1', 1, 18, 28), chart('c2', 2)],
            rows: [[['c1']], [['c2']]],
            size: { w: 22, h: 18 },
        },
        {
            name: 'the card that closes a line widens to cell 46',
            cards: [key('k1', 1), key('k2', 2), key('k3', 3)],
            rows: [[['k1'], ['k2'], ['k3']]],
            size: { w: 16, h: 7 },
        },
        {
            name: 'a line closes at cell 46 on a wider board',
            cards: [chart('c1', 1), chart('c2', 2, 18, 20)],
            cols: 50,
            rows: [[['c1'], ['c2']]],
            size: { w: 23, h: 16 },
        },
        {
            name: 'a card another can still follow keeps its start width',
            cards: [chart('c1', 1), chart('c2', 2, 18, 20)],
            cols: 61,
            rows: [[['c1'], ['c2']]],
            size: { w: 20, h: 18 },
        },
        {
            name: 'a key number goes under one that closed its line beside a taller chart',
            cards: [chart('c1', 1), key('k1', 2), key('k2', 3)],
            rows: [[['c1'], ['k1', 'k2']]],
            size: { w: 18, h: 7 },
        },
        {
            name: 'a stack taller than the chart beside it is refused',
            cards: [chart('c1', 1, 13), key('k1', 2), key('k2', 3)],
            rows: [[['c1'], ['k1']], [['k2']]],
            size: { w: 14, h: 8 },
        },
        {
            name: 'a chart does not go under a key number',
            cards: [chart('c1', 1, 40), key('k1', 2), chart('c2', 3)],
            rows: [[['c1'], ['k1']], [['c2']]],
            size: { w: 22, h: 18 },
        },
        {
            name: 'a wrapped row takes a card on its last line',
            cards: [chart('c1', 1), chart('c2', 1), key('k1', 2)],
            change: (state) =>
                moveTo(setWidth(state, 'c1', 30), 'c2', {
                    type: 'cell',
                    row: 0,
                    index: 1,
                }),
            rows: [[['c1'], ['c2'], ['k1']]],
            size: { w: 18, h: 7 },
        },
        {
            name: 'a line with a card the reader widened takes no other',
            cards: [key('k1', 1), key('k2', 2)],
            change: widen('k1', 18),
            rows: [[['k1']], [['k2']]],
            size: { w: 14, h: 8 },
        },
        {
            name: 'a closing card widens no further than a board under cell 46 has room for',
            cards: [chart('c1', 1, 18, 18), chart('c2', 2, 18, 16)],
            cols: 40,
            rows: [[['c1'], ['c2']]],
            size: { w: 21, h: 14 },
        },
        {
            name: 'a key number wider than the stack beside the chart stands beside it',
            cards: [chart('c1', 1, 30), key('k1', 2), sized('k2', 3, 18, 8, 18)],
            cols: 61,
            rows: [[['c1'], ['k1'], ['k2']]],
            size: { w: 18, h: 8 },
        },
        {
            name: 'a card as wide as arrival makes it still takes others when the view widens',
            cards: [key('k1', 1), chart('c1', 2, 24), key('k2', 3), key('k3', 4)],
            cols: 75,
            change: widen('c1', 30),
            rows: [[['k1'], ['c1'], ['k2', 'k3']]],
            size: { w: 14, h: 8 },
        },
        {
            name: 'a later card wider than arrival makes one was widened by the reader',
            cards: [key('k1', 1), chart('c1', 2), key('k2', 3)],
            cols: 75,
            change: widen('c1', 31),
            rows: [[['k1'], ['c1']], [['k2']]],
            size: { w: 14, h: 8 },
        },
        {
            name: 'a chart whose added width would make its line taller keeps its start width',
            cards: [key('k1', 1), growing('c1', 2)],
            rows: [[['k1'], ['c1']]],
            size: { w: 22, h: 22 },
        },
        {
            name: 'a chart that grows no taller than its line widens to cell 46',
            cards: [chart('c1', 1, 30, 16), growing('c2', 2)],
            rows: [[['c1'], ['c2']]],
            size: { w: 29, h: 29 },
        },
        {
            name: 'a key number goes under a short chart beside a taller one, at its widest',
            cards: [chart('c1', 1, 18), chart('c2', 1, 10), key('k1', 2)],
            rows: [[['c1'], ['c2', 'k1']]],
            size: { w: 18, h: 7 },
        },
        {
            name: 'a key number that would stand below the taller chart opens a row',
            cards: [chart('c1', 1, 17), chart('c2', 1, 10), key('k1', 2)],
            rows: [[['c1'], ['c2']], [['k1']]],
            size: { w: 14, h: 8 },
        },
        {
            name: 'an answer whose line is full ends the row below it',
            cards: [chart('c1', 1, 18, 34), chart('c2', 2), chart('c3', 3)],
            anchors: { 3: 'c1' },
            rows: [[['c1']], [['c2'], ['c3']]],
            size: { w: 22, h: 18 },
        },
        {
            name: 'an answer opens a row where neither its line nor the row below has room',
            cards: [chart('c1', 1, 18, 34), chart('c2', 2, 18, 34), chart('c3', 3)],
            anchors: { 3: 'c1' },
            rows: [[['c1']], [['c3']], [['c2']]],
            size: { w: 22, h: 18 },
        },
        {
            name: 'an answer with a card in its line opens a row, above another question',
            cards: [chart('c1', 1), unshrinking('c2', 2, 30), chart('c3', 3), key('k3', 3)],
            anchors: { 3: 'c1' },
            rows: [[['c1'], ['c3']], [['k3']], [['c2']]],
            size: { w: 14, h: 8 },
        },
        {
            name: 'an answer stands beside the card it was asked about, above later rows',
            cards: [chart('c1', 1), chart('c2', 1, 18, 30), key('k1', 2)],
            anchors: { 2: 'c1' },
            rows: [[['c1'], ['k1']], [['c2']]],
            size: { w: 18, h: 7 },
        },
    ];
    for (const { name, cards, cols = 46, anchors, change, rows, size } of lines) {
        test(name, () => {
            const state = place(cards, cols, { anchors, change });
            const { w, h } = state.size[cards[cards.length - 1].id];
            assert.deepEqual(state.rows, rows);
            assert.deepEqual({ w, h }, size);
            assertSpaced(rectsOf(state, cols).rects, name);
            assertInside(rectsOf(state, cols).rects, cols, name);
        });
    }

    test('a chart takes the place of its outline over a key number outline', () => {
        const before: RowsState = {
            rows: [[['c'], ['oc', 'ok']]],
            size: { c: { w: 22, h: 30 }, oc: { w: 22, h: 19 }, ok: { w: 18, h: 8 } },
            drawn: {},
        };
        const over: ArriveContext = { ...ctxAt(46), small: (id) => id === 'ok' };
        const card = chart('new', 1);

        const after = replaceOutline(
            before,
            'oc',
            card,
            { ...over, outline: (id) => id.startsWith('o') },
            { keepsWidth: true },
        );

        assert.deepEqual(after.rows, [[['c'], ['new', 'ok']]]);
    });

    test('a line still takes cards once the chart over its first key number goes', () => {
        const tall = chart('c1', 1, 30);
        const cards = [tall, chart('c2', 1), key('k', 1)];
        const under = moveTo(arrive(emptyRows(), cards, contextOf(cards, 46)), 'k', {
            type: 'stack',
            row: 0,
            cell: 0,
            index: 1,
        });
        const rows = [[['c2', 'k']]];
        const state = { ...remove(setWidth(under, 'k', 18), 'c1'), rows };
        const next = chart('c3', 2);

        assert.deepEqual(arrive(state, [next], contextOf([...cards, next], 46)).rows, [
            [['c2', 'k'], ['c3']],
        ]);
    });

    test('an arrival resizes and reorders no card of a random board, and comes last in its row', () => {
        let seed = 11;
        const pick = (n: number) => {
            seed = (seed * 48271) % 2147483647;
            return seed % n;
        };
        let joined = 0;
        for (let board = 0; board < 300; board++) {
            const cols = [46, 50, 61, 65][pick(4)];
            const cards = Array.from({ length: 3 + pick(8) }, (_, i) =>
                pick(2)
                    ? key(`k${i}`, 1 + pick(5), 6 + pick(5))
                    : chart(`c${i}`, 1 + pick(5), 10 + pick(14), 16 + pick(19)),
            );
            const ctxOf = contextOf(cards, cols);
            let state = emptyRows();
            for (const card of cards) {
                const order = readingOrder(state.rows);
                // The reader widens a card and moves another now and then.
                if (order.length > 2 && !pick(3)) {
                    state = setWidth(state, order[pick(order.length)], 12 + pick(22));
                    state = moveTo(state, order[pick(order.length)], { type: 'row', index: 0 });
                }
                const anchors = order.length ? { [card.turn!]: order[pick(order.length)] } : {};
                const next = arrive(state, [card], ctxOf, anchors);
                const label = `board ${board}, ${card.id}`;
                const own = next.rows.find((row) => row.flat().includes(card.id))!;
                assert.deepEqual(
                    next.rows
                        .map((row) =>
                            row
                                .map((cell) => cell.filter((id) => id !== card.id))
                                .filter((cell) => cell.length),
                        )
                        .filter((row) => row.length),
                    state.rows,
                    label,
                );
                for (const id of readingOrder(state.rows)) {
                    assert.equal(next.size[id], state.size[id], label);
                }
                assert.equal(own.flat().at(-1), card.id, label);
                const [was, now] = [rectsOf(state, cols).rects, rectsOf(next, cols).rects];
                for (const id of Object.keys(was)) {
                    assert.equal(now[id].col, was[id].col, label);
                    assert.ok(now[id].row >= was[id].row, label);
                }
                assertSpaced(now, label);
                if (own.flat().length > 1) joined++;
                state = next;
            }
        }
        assert.ok(joined > 100, `${joined} cards joined a row`);
    });

    test('a card that takes an outline on a random board moves no landed card sideways, and Undo after Tidy restores it as drawn', () => {
        let seed = 5;
        const pick = (n: number) => {
            seed = (seed * 48271) % 2147483647;
            return seed % n;
        };
        const small = (id: string) => id.startsWith('k');
        let pinned = 0;
        let undone = 0;
        for (let board = 0; board < 600; board++) {
            // Every sixth board is a phone's one column.
            const column: Column = board % 6 === 0 && small;
            const view = column ? 22 : 22 + pick(59);
            const draw = (state: RowsState) => rectsOf(state, view, { column }).rects;
            const cards = Array.from({ length: 3 + pick(6) }, (_, i) =>
                pick(2)
                    ? sized(`k${i}`, 1 + pick(3), pick(3) ? 14 : 18, 6 + pick(5), 18)
                    : chart(`c${i}`, 1 + pick(3), 10 + pick(14), 16 + pick(19)),
            );
            // Each card's outline is of its own kind, or now and then another.
            const outlines = new Map(
                cards.map((card) => {
                    const as = pick(5) ? small(card.id) : !small(card.id);
                    const id = `${as ? 'k' : 'c'}:${card.id}`;
                    const outline = as ? key(id, card.turn!) : chart(id, card.turn!);
                    return [card.id, { outline, keepsWidth: as === small(card.id) }];
                }),
            );
            const ctxOf: ArriveContext = {
                ...contextOf(
                    [...cards, ...[...outlines.values()].map(({ outline }) => outline)],
                    Math.max(view, 46),
                ),
                outline: (id) => id.includes(':'),
            };
            // A card's report at the width it is drawn at, as the board sends it
            // when that width changes.
            const reported = new Map<string, number>();
            const measure = (from: RowsState) => {
                let state = from;
                for (const [id, { w }] of Object.entries(draw(state))) {
                    if (id.includes(':') || reported.get(id) === w) continue;
                    reported.set(id, w);
                    const rows = cards.find((card) => card.id === id)!.sizing!.heightAt(w) + 1;
                    state = fit(state, id, {
                        rows,
                        width: w,
                        settled: true,
                        shaped: false,
                        flex: { min: rows, max: rows + 3, ideal: rows },
                    });
                }
                return state;
            };

            let state = emptyRows();
            for (let turn = 1; turn <= 3; turn++) {
                const own = cards.filter((card) => card.turn === turn);
                state = arrive(
                    state,
                    own.map(({ id }) => outlines.get(id)!.outline),
                    ctxOf,
                );
                // The cards land in any order.
                for (const card of own.toSorted(() => pick(3) - 1)) {
                    const { outline, keepsWidth } = outlines.get(card.id)!;
                    const next = replaceOutline(state, outline.id, card, ctxOf, { keepsWidth });
                    const label = `board ${board} at ${view}, ${card.id}`;
                    const [was, now] = [draw(state), draw(next)];
                    const landed = readingOrder(state.rows).filter((id) => !id.includes(':'));
                    assert.deepEqual(
                        readingOrder(next.rows).filter((id) => landed.includes(id)),
                        landed,
                        label,
                    );
                    for (const id of landed) {
                        assert.equal(next.size[id], state.size[id], label);
                        assert.deepEqual(
                            [now[id].col, now[id].w, now[id].h],
                            [was[id].col, was[id].w, was[id].h],
                            `${label} moves ${id}`,
                        );
                    }
                    assertSpaced(now, label);
                    assertInside(now, view, label);
                    if (next.size[card.id].held) pinned++;
                    state = measure(next);
                }
                // The reader sizes a card, also past the view's width.
                const order = readingOrder(state.rows);
                if (order.length && !pick(2)) {
                    state = measure(setWidth(state, order[pick(order.length)], 14 + pick(21)));
                }
            }

            const before = draw(state);
            const tidyContext = {
                cols: view,
                small,
                sizing: (id: string) => {
                    const card = cards.find((each) => each.id === id)!;
                    return {
                        start: card.w,
                        min: 14,
                        max: small(id) ? 26 : 34,
                        heightAt: card.sizing!.heightAt,
                    };
                },
            };
            const tidied = levelRows(measure(tidyWidths(state, tidyContext)), undefined, view);
            const back = measure(restoreChoices(tidied, state));
            assert.deepEqual(back.rows, state.rows, `board ${board}`);
            assert.deepEqual(draw(back), before, `board ${board} at ${view}, Undo`);
            if (tidied.rows !== state.rows) undone++;
        }
        assert.ok(pinned > 50, `${pinned} cards kept their outline's width`);
        assert.ok(undone > 300, `${undone} boards undone`);
    });

    test("a card in an outline's place fits its line", () => {
        const first = key('k1', 1);
        const outline = chart('outline', 1);
        const follows = key('k2', 1);
        const board = (...rest: ArrivingCard[]) => {
            const ctxOf = contextOf([first, outline, ...rest], 46);
            return { state: arrive(emptyRows(), [first, outline, ...rest], ctxOf), ctxOf };
        };
        const cases = [
            {
                name: 'a chart takes the width the outline closed at, and its own height there',
                card: chart('c', 1, 22),
                keepsWidth: true,
                rows: [[['k1'], ['c']]],
                size: { w: 30, h: 17 },
            },
            {
                name: 'a wider card that would overflow the line is placed again, squeezed into it',
                card: sized('t', 1, 36, 14, 36),
                keepsWidth: true,
                rows: [[['k1'], ['t']]],
                size: { w: 31, h: 17 },
            },
            {
                name: 'a key number that fits keeps the place, at its start size',
                card: key('k', 1),
                keepsWidth: false,
                rows: [[['k1'], ['k']]],
                size: { w: 14, h: 8 },
            },
            {
                name: 'a card wider than the room is placed again, on a row of its own',
                card: { ...sized('t', 1, 34, 14, 34), sizing: undefined },
                keepsWidth: false,
                rows: [[['k1']], [['t']]],
                size: { w: 34, h: 14 },
            },
        ];
        for (const { name, card, keepsWidth, rows, size } of cases) {
            const { state, ctxOf } = board();
            const next = replaceOutline(state, 'outline', card, ctxOf, { keepsWidth });
            assert.deepEqual(next.rows, rows, name);
            assert.deepEqual(next.size[card.id], size, name);
            assertInside(rectsOf(next, 46).rects, 46, name);
            assert.equal(next.size['outline'], undefined, name);
        }

        // A card that fits takes the place of an outline alone in its row,
        // though the row above has room.
        const alone = contextOf([first, outline], 46);
        const below = moveTo(arrive(emptyRows(), [first, outline], alone), 'outline', {
            type: 'row',
            index: 1,
        });
        const kept = replaceOutline(below, 'outline', key('k', 1), alone, { keepsWidth: false });
        assert.deepEqual(kept.rows, [[['k1']], [['k']]]);
        assert.deepEqual(kept.size['k'], { w: 14, h: 8 });

        // In a shared row a card that fits keeps the place, though on arrival
        // it would stack under the key number before it.
        const tall = chart('c1', 1, 30);
        const shared = contextOf([tall, first, outline], 61);
        const three = arrive(emptyRows(), [tall, first, outline], shared);
        assert.deepEqual(three.rows, [[['c1'], ['k1'], ['outline']]]);
        assert.deepEqual(
            replaceOutline(three, 'outline', key('k', 1), shared, { keepsWidth: false }).rows,
            [[['c1'], ['k1'], ['k']]],
        );

        // A card that overflows the line keeps the place when others follow
        // the outline, so the order holds.
        const { state, ctxOf } = board(follows);
        const followed = moveTo(state, 'k2', { type: 'cell', row: 0, index: 2 });
        const wide = sized('t', 1, 36, 14, 36);
        assert.deepEqual(
            replaceOutline(followed, 'outline', wide, ctxOf, { keepsWidth: true }).rows,
            [[['k1'], ['t'], ['k2']]],
        );
    });
});

describe('a landed card beside an outline', () => {
    // A board of `rows`, where a name starting with `o` is an outline, and the
    // card that takes the place of `o`. Each size is a width.
    const take = (rows: string[][][], widths: Record<string, number>, card: ArrivingCard) => {
        const size = Object.fromEntries(
            Object.entries(widths).map(([id, w]) => [id, { w, h: id.startsWith('c') ? 20 : 8 }]),
        );
        const before: RowsState = { rows, size, drawn: {} };
        const after = replaceOutline(
            before,
            'o',
            card,
            {
                cols: 61,
                turnOf: () => 1,
                small: (id) => !id.startsWith('c'),
                outline: (id) => id.startsWith('o'),
            },
            { keepsWidth: false },
        );
        return { before, after };
    };
    const landing = (w: number, small: boolean): ArrivingCard => ({
        id: 'new',
        turn: 1,
        w,
        h: 12,
        small,
        sizing: { min: w, max: w, heightAt: (at) => Math.ceil((w * 12) / at) },
    });
    const cases: {
        name: string;
        rows: string[][][];
        widths: Record<string, number>;
        card: ArrivingCard;
        expect: string[][][];
        w: number;
    }[] = [
        {
            name: "a wider card keeps its outline's width before a landed card",
            rows: [[['o'], ['k']]],
            widths: { o: 22, k: 14 },
            card: landing(30, false),
            expect: [[['new'], ['k']]],
            w: 22,
        },
        {
            name: "a narrower card keeps its outline's width before a landed card",
            rows: [[['o'], ['k']]],
            widths: { o: 22, k: 14 },
            card: landing(14, true),
            expect: [[['new'], ['k']]],
            w: 22,
        },
        {
            name: 'a wider card takes its own width before an outline alone',
            rows: [[['o'], ['o2']]],
            widths: { o: 22, o2: 14 },
            card: landing(30, false),
            expect: [[['new'], ['o2']]],
            w: 30,
        },
        {
            name: 'a key number wider than its stack keeps the width of the stack',
            rows: [[['c'], ['k', 'o']]],
            widths: { c: 22, k: 14, o: 14 },
            card: landing(18, true),
            expect: [[['c'], ['k', 'new']]],
            w: 14,
        },
        {
            name: 'a chart leaves the stack its outline stood in for the space beside it',
            rows: [[['c'], ['k', 'o']]],
            widths: { c: 22, k: 14, o: 14 },
            card: landing(22, false),
            expect: [[['c'], ['k'], ['new']]],
            w: 22,
        },
        {
            name: 'a chart leaves the stack for a row of its own where the line is full',
            rows: [[['c'], ['k', 'o'], ['k2']]],
            widths: { c: 22, k: 14, o: 14, k2: 14 },
            card: landing(22, false),
            expect: [[['c'], ['k'], ['k2']], [['new']]],
            w: 22,
        },
        {
            name: 'a chart stays in a stack that its outline alone holds wide',
            rows: [[['k', 'o'], ['k2']]],
            widths: { k: 14, o: 22, k2: 14 },
            card: landing(30, false),
            expect: [[['k', 'new'], ['k2']]],
            w: 22,
        },
    ];
    for (const { name, rows, widths, card, expect, w } of cases) {
        test(name, () => {
            const { before, after } = take(rows, widths, card);
            assert.deepEqual(after.rows, expect);
            assert.equal(after.size.new.w, w);
            const [was, now] = [before, after].map((state) => rectsOf(state, 61).rects);
            for (const id of Object.keys(widths).filter((each) => !each.startsWith('o'))) {
                assert.deepEqual([now[id].col, now[id].w], [was[id].col, was[id].w], id);
            }
        });
    }
});

describe('fit and heights', () => {
    const one = (size = { w: 26, h: 12 }): RowsState => ({
        rows: [[['c']]],
        size: { c: size },
        drawn: {},
    });

    test('a fit changes heights only: no card moves sideways and the rows hold', () => {
        const state = mixed();
        const before = rectsOf(state, 54).rects;
        const next = fit(state, 's1', report(10, { width: 17, shaped: false }));
        const after = rectsOf(next, 54).rects;
        assert.deepEqual(next.rows, state.rows);
        for (const id of Object.keys(before)) assert.equal(after[id].col, before[id].col, id);
        assert.equal(after.s1.h, 10);
        assertSpaced(after, 'fit');
    });

    test('an ask stays open through an unsettled or unechoed report and closes on the echo', () => {
        let state = fit(one(), 'c', report(15));
        state = setHeight(state, 'c', 18);
        assert.equal(shownHeight(state.size.c), 18);

        state = fit(state, 'c', report(18, { settled: false, asked: 18 }));
        assert.equal(state.size.c.ask, 18);
        state = fit(state, 'c', report(16));
        assert.equal(state.size.c.ask, 18);
        assert.equal(shownHeight(state.size.c), 18);

        state = fit(state, 'c', report(17, { asked: 18 }));
        assert.equal(state.size.c.ask, undefined);
        assert.equal(shownHeight(state.size.c), 17);
    });

    test('an open ask shows within the card band', () => {
        const state = setHeight(fit(one(), 'c', report(15)), 'c', 40);
        assert.equal(shownHeight(state.size.c), 20);
    });

    test('a report at a drawn width changes neither size nor the save', () => {
        const state = fit(one(), 'c', report(15));
        const narrow = fit(state, 'c', report(9, { width: 18 }));
        assert.deepEqual(narrow.size, state.size);
        assert.deepEqual(saveOf(narrow, 18), saveOf(state, 18));
        assert.equal(rectsOf(narrow, 18).rects.c.h, 9);
        assert.equal(rectsOf(narrow, 54).rects.c.h, 15);
    });

    const keyFlex = { min: 9, max: 14, ideal: 9 };
    const loads: {
        name: string;
        saved: number;
        pads?: Record<string, number>;
        keyNumber?: boolean;
        reports: FitReport[];
        h: number;
        pad?: number;
    }[] = [
        {
            name: 'a key number from a save without pads keeps the height its reader gave it',
            saved: 12,
            keyNumber: true,
            reports: [
                report(8, { settled: false, shaped: false, flex: keyFlex }),
                report(9, { shaped: false, flex: keyFlex }),
            ],
            h: 12,
            pad: 3,
        },
        {
            name: 'a table from a save without pads takes no pad from its saved height',
            saved: 45,
            reports: [report(16, { shaped: false, flex: { min: 16, max: 19, ideal: 16 } })],
            h: 16,
        },
        {
            name: 'a saved pad holds through an unsettled report and returns',
            saved: 12,
            pads: { c: 2 },
            reports: [
                report(8, { settled: false, shaped: false, flex: keyFlex }),
                report(10, { shaped: false, flex: keyFlex }),
            ],
            h: 12,
            pad: 2,
        },
        {
            name: 'a saved pad is clamped to the band at the first settled fit',
            saved: 15,
            pads: { c: 5 },
            reports: [report(10, { shaped: false, flex: { min: 10, max: 13, ideal: 10 } })],
            h: 13,
            pad: 3,
        },
        {
            name: 'a key number in a save with pads takes its saved pad, not its height',
            saved: 12,
            pads: {},
            keyNumber: true,
            reports: [report(9, { shaped: false, flex: keyFlex })],
            h: 9,
        },
        {
            name: 'a loaded chart height is its first paint only',
            saved: 20,
            reports: [report(15, { settled: false }), report(15)],
            h: 15,
        },
    ];
    for (const { name, saved, pads, keyNumber = false, reports, h, pad } of loads) {
        test(name, () => {
            const loaded = rowsFromOrder(
                ['c'],
                [[['c']]],
                { c: { w: 26, h: saved } },
                { pads, keyNumber: () => keyNumber },
            );
            const first = fit(loaded, 'c', reports[0]);
            if (reports.length > 1) assert.equal(first.size.c.h, saved, 'unsettled holds');
            const state = reports.slice(1).reduce((s, r) => fit(s, 'c', r), first);
            assert.equal(state.size.c.h, h);
            assert.equal(state.size.c.pad, pad);
            assert.equal(state.size.c.saved, undefined);
        });
    }

    test('a content card height sets its pad within its band and follows its content', () => {
        const flex = { min: 9, max: 14, ideal: 9 };
        let state = fit(one(), 'c', report(9, { shaped: false, flex }));
        state = setHeight(state, 'c', 30);
        assert.deepEqual([state.size.c.h, state.size.c.pad], [14, 5]);
        state = fit(state, 'c', report(11, { shaped: false, flex: { ...flex, max: 14 } }));
        assert.deepEqual([state.size.c.h, state.size.c.pad], [14, 3]);
    });

    test('pads are saved and read back; a save waiting on a key number height writes none', () => {
        const flex = { min: 9, max: 14, ideal: 9 };
        const padded = setHeight(fit(one(), 'c', report(9, { shaped: false, flex })), 'c', 12);
        const saved = saveOf(padded, 54);
        assert.deepEqual(saved.pads, { c: 3 });
        assert.deepEqual(saveOf(fit(one(), 'c', report(9, { shaped: false, flex })), 54).pads, {});

        const again = rowsFromOrder(['c'], saved.order, saved.layout, {
            pads: saved.pads,
            keyNumber: () => true,
        });
        assert.equal(saveOf(again, 54).pads?.c, 3, 'a held card saves its loaded pad');
        const settled = fit(again, 'c', report(10, { shaped: false, flex }));
        assert.deepEqual([settled.size.c.h, settled.size.c.pad], [13, 3]);

        const legacy = rowsFromOrder(['c'], saved.order, saved.layout, { keyNumber: () => true });
        assert.equal(saveOf(legacy, 54).pads, undefined);
    });

    test('a width change clears the pad and the ask', () => {
        const flex = { min: 9, max: 14, ideal: 9 };
        const padded = setHeight(fit(one(), 'c', report(9, { shaped: false, flex })), 'c', 12);
        const asked = setHeight(fit(one(), 'c', report(15)), 'c', 18);
        for (const state of [padded, asked]) {
            const size = setWidth(state, 'c', 30).size.c;
            assert.equal(size.w, 30);
            assert.equal(size.pad, undefined);
            assert.equal(size.ask, undefined);
        }
    });

    test('a report that changes only the least height Tidy gives is taken', () => {
        const flex = { min: 14, max: 68, ideal: 23, tidyMin: 23 };
        const more = { ...flex, tidyMin: 26 };
        const own = fit(fit(one(), 'c', report(23, { flex })), 'c', report(23, { flex: more }));
        assert.deepEqual(own.size.c.flex, more);
        const drawn = fit(
            fit(one(), 'c', report(23, { width: 18, flex })),
            'c',
            report(23, { width: 18, flex: more }),
        );
        assert.deepEqual(drawn.drawn.c.flex, more);
    });

    test('a card taking the width it is drawn at takes the report it sent there', () => {
        const narrow = { min: 6, max: 12, ideal: 9 };
        const drawn = fit(fit(one(), 'c', report(15)), 'c', report(9, { width: 18, flex: narrow }));
        const adopted = setWidth(drawn, 'c', 18);
        assert.deepEqual(
            [adopted.size.c.h, adopted.size.c.flex, rectsOf(drawn, 18).rects.c.h],
            [9, narrow, 9],
        );
        assert.equal(saveOf(adopted, 18).layout.c.h, 9);
        assert.equal(shownHeight(setHeight(adopted, 'c', 11).size.c), 11, 'within the band');
        assert.equal(shownHeight(setHeight(adopted, 'c', 16).size.c), 12, 'over the band');
        assert.equal(setWidth(drawn, 'c', 20).size.c.h, 15, 'another width keeps its fit');
    });
});

describe('restoreChoices', () => {
    const content = (rows: number, max: number, pad?: number): RowsState['size'][string] => ({
        w: 20,
        h: rows + (pad ?? 0),
        flex: { min: rows, max, ideal: rows },
        shaped: false,
        ...(pad ? { pad } : {}),
    });
    const before: RowsState = {
        rows: [[['note'], ['gone']], [['chart']]],
        size: {
            note: content(9, 14, 3),
            gone: content(8, 11),
            chart: { w: 26, h: 15, flex: { min: 10, max: 20, ideal: 15 }, shaped: true },
        },
        drawn: {},
    };
    // After a press: the note lost its pad and its text grew by two rows, the
    // chart was asked a height, `gone` was removed, and `late` arrived beside
    // the chart.
    const now: RowsState = {
        rows: [[['chart'], ['late']], [['note']]],
        size: {
            note: content(11, 16),
            chart: { ...before.size.chart, h: 18, ask: 18 },
            late: content(6, 9),
        },
        drawn: {},
    };
    const restored = restoreChoices(now, before);

    test('a content card keeps its present fit and takes back its pad', () => {
        assert.deepEqual([restored.size.note.h, restored.size.note.pad], [14, 3]);
        assert.deepEqual(restored.size.note.flex, now.size.note.flex);
    });

    test('a shape card takes back its height and loses the ask the press set', () => {
        assert.deepEqual([restored.size.chart.h, restored.size.chart.ask], [15, undefined]);
        assert.deepEqual(restored.size.chart.flex, now.size.chart.flex);
    });

    test('a shape card whose band no longer reaches its earlier height keeps its fit', () => {
        const chart = { ...now.size.chart, flex: { min: 16, max: 22, ideal: 18 } };
        const narrow = { ...now, size: { ...now.size, chart } };
        assert.equal(restoreChoices(narrow, before).size.chart.h, 18);
    });

    test('the rows come back, a removed card stays removed and an added one keeps its place', () => {
        assert.deepEqual(restored.rows, [[['note']], [['chart'], ['late']]]);
        assert.equal(restored.size.gone, undefined);
        assert.equal(restored.size.late, now.size.late);
    });

    test('a card at another width takes its earlier size whole', () => {
        const wide = { ...now, size: { ...now.size, note: { ...content(7, 12), w: 30 } } };
        assert.deepEqual(restoreChoices(wide, before).size.note, before.size.note);
    });
});

describe('remove and rename', () => {
    const removals = [
        { name: 'a cell: the next cell takes its place', id: 'chart', next: 's1', takes: 'chart' },
        { name: 'from a stack: the card below rises', id: 's1', next: 's2', takes: 's1' },
        { name: 'a sole row: the next row rises', id: 'drc', next: 'peak', takes: 'drc' },
        {
            name: 'a cell of a row: the right cell slides left',
            id: 'peak',
            next: 'low',
            takes: 'peak',
        },
    ];
    for (const { name, id, next, takes } of removals) {
        test(`remove ${name}`, () => {
            const state = id === 'drc' || id === 'peak' ? seven() : mixed();
            const before = rectsOf(state, 54).rects;
            const after = rectsOf(remove(state, id), 54).rects;
            assert.equal(after[id], undefined);
            assert.equal(after[next].col, before[takes].col);
            assert.equal(after[next].row, before[takes].row);
            assertSpaced(after, `remove ${id}`);
        });
    }

    test('a replacement keeps its place and width', () => {
        const state = rename(mixed(), 's1', 'fresh');
        assert.deepEqual(state.rows[0], [['chart'], ['fresh', 's2']]);
        assert.deepEqual(state.size.fresh, { w: 17, h: 8 });
        assert.equal(state.size.s1, undefined);
    });

    test('a replacement keeps the height a reader gave a content card, within its band', () => {
        const flex = { min: 9, max: 14, ideal: 9 };
        const one: RowsState = { rows: [[['c']]], size: { c: { w: 26, h: 12 } }, drawn: {} };
        const padded = setHeight(fit(one, 'c', report(9, { shaped: false, flex })), 'c', 12);
        const fresh = rename(padded, 'c', 'fresh');
        assert.deepEqual(fresh.size.fresh, { w: 26, h: 12, pad: 3 });
        const same = fit(fresh, 'fresh', report(9, { shaped: false, flex }));
        assert.deepEqual([same.size.fresh.h, same.size.fresh.pad], [12, 3]);
        const tight = fit(fresh, 'fresh', report(9, { shaped: false, flex: { ...flex, max: 10 } }));
        assert.deepEqual([tight.size.fresh.h, tight.size.fresh.pad], [10, 1]);
    });
});

describe('drag', () => {
    // Without `avg`, the seven-card board has rows at 0, 19, 29 and 40, and
    // cells at columns 0 and 21.
    const zones: {
        name: string;
        id: string;
        point: { col: number; row: number };
        target: DropTarget;
    }[] = [
        {
            name: 'the left third of a cell inserts before it',
            id: 'avg',
            point: { col: 23, row: 21 },
            target: { type: 'cell', row: 1, index: 1 },
        },
        {
            name: 'the right third of a cell inserts after it',
            id: 'avg',
            point: { col: 39, row: 21 },
            target: { type: 'cell', row: 1, index: 2 },
        },
        {
            name: 'the lower 40% of a card stacks under it',
            id: 'avg',
            point: { col: 31, row: 26 },
            target: { type: 'stack', row: 1, cell: 1, index: 1 },
        },
        {
            name: 'the upper middle goes to the nearer side',
            id: 'avg',
            point: { col: 30, row: 22 },
            target: { type: 'cell', row: 1, index: 1 },
        },
        {
            name: 'the band between rows makes a row there',
            id: 'change',
            point: { col: 10, row: 28.5 },
            target: { type: 'row', index: 2 },
        },
        {
            name: 'above the first row makes a first row',
            id: 'change',
            point: { col: 10, row: 0.5 },
            target: { type: 'row', index: 0 },
        },
        {
            name: 'below the last row makes a last row',
            id: 'change',
            point: { col: 10, row: 90 },
            target: { type: 'row', index: 4 },
        },
    ];
    for (const { name, id, point, target } of zones) {
        test(name, () => {
            assert.deepEqual(dragTarget(seven(), id, point, null, 54), target);
        });
    }

    test('a card too wide for the cell does not stack there', () => {
        const state = setWidth(setWidth(seven(), 'avg', 26), 'low', 8);
        assert.deepEqual(dragTarget(state, 'avg', { col: 24, row: 26 }, null, 54), {
            type: 'cell',
            row: 1,
            index: 1,
        });
    });

    test('a drag that has not moved far keeps the card in place', () => {
        // A tall card above two shorter ones. With it taken out, the next
        // row slides up into its place.
        const tall = rowsFromOrder(['A', 'B', 'C'], [[['A']], [['B']], [['C']]], {
            A: { w: 20, h: 20 },
            B: { w: 20, h: 10 },
            C: { w: 20, h: 10 },
        });
        let points = 0;
        for (const cols of [54, 18]) {
            for (const state of [tall, seven(), mixed()]) {
                const { rects } = rectsOf(state, cols);
                for (const [id, rect] of Object.entries(rects)) {
                    for (let row = rect.row; row < rect.row + rect.h; row += 0.5) {
                        for (let col = rect.col; col < rect.col + rect.w; col += 0.5) {
                            const point = { col, row };
                            const target = dragTarget(state, id, point, originOf(state, id), cols);
                            assert.ok(target);
                            assert.equal(
                                moveTo(state, id, target),
                                state,
                                `${id} at ${col},${row}`,
                            );
                            points++;
                        }
                    }
                }
            }
        }
        assert.ok(points > 10000, `only ${points} points sampled`);
    });

    test('a zone edge keeps the target until the pointer is 0.75 cells inside', () => {
        const state = seven();
        const first = dragTarget(state, 'avg', { col: 23, row: 21 }, null, 54);
        // `low` spans columns 21 to 41, split at its centre, column 31.
        assert.deepEqual(dragTarget(state, 'avg', { col: 31.3, row: 21 }, first, 54), first);
        assert.notDeepEqual(dragTarget(state, 'avg', { col: 32, row: 21 }, first, 54), first);
    });

    test('the drop equals the preview at sampled points, widths and boards', () => {
        const kinds = new Set<string>();
        for (const cols of [54, 40, 18]) {
            for (const state of [seven(), mixed()]) {
                const height = rectsOf(state, cols).height;
                for (const id of Object.keys(state.size)) {
                    let prev = originOf(state, id);
                    for (let row = -2; row < height + 4; row += 1.7) {
                        for (let col = -1; col < cols + 2; col += 2.3) {
                            const point = { col, row };
                            const target = dragTarget(state, id, point, prev, cols);
                            assert.ok(target);
                            kinds.add(target.type);
                            assert.deepEqual(dragTarget(state, id, point, target, cols), target);
                            const { rects } = rectsOf(moveTo(state, id, target), cols);
                            const label = `${id} at ${col},${row} cols ${cols}`;
                            assertSpaced(rects, label);
                            assertInside(rects, cols, label);
                            prev = target;
                        }
                    }
                }
            }
        }
        assert.deepEqual([...kinds].toSorted(), ['cell', 'row', 'stack']);
    });
});

describe('a drag on a board drawn in one column', () => {
    // Reading order a, b, c, d, e. At 21 columns `a`, `b` and `c` wrap to a
    // line each, and `d` and `e` are a stack.
    const sized = (rows: string[][][], h: (id: string) => number): RowsState => ({
        rows,
        size: Object.fromEntries(rows.flat(2).map((id) => [id, { w: 20, h: h(id) }])),
        drawn: {},
    });
    const board = () => sized([[['a'], ['b'], ['c']], [['d', 'e']]], () => 9);
    // A tall card and three short ones, each a row, and the tall card last.
    const tallFirst = () =>
        sized([[['tall']], [['p']], [['q']], [['r']]], (id) => (id === 'tall' ? 24 : 4));
    const tallLast = () =>
        sized([[['p']], [['q']], [['r']], [['tall']]], (id) => (id === 'tall' ? 24 : 4));
    const COLS = 21;
    const dropAt = (state: RowsState, id: string, col: number, row: number) => {
        const target = columnTarget(state, id, { col, row }, null, COLS);
        assert.ok(target, `${id} at ${row}`);
        return moveTo(state, id, target);
    };
    // The gap under a card in the column as drawn when the card is lifted.
    const under = (state: RowsState, above: string) => {
        const rect = rectsOf(state, COLS, { column: true }).rects[above];
        return rect.row + rect.h + GAP / 2;
    };

    const drops: { name: string; id: string; above: string; rows: string[][][] }[] = [
        {
            name: 'between two cells of a row lands between them',
            id: 'e',
            above: 'b',
            rows: [[['a'], ['b'], ['e'], ['c']], [['d']]],
        },
        {
            name: 'between two cards of a stack joins the stack',
            id: 'a',
            above: 'd',
            rows: [[['b'], ['c']], [['d', 'a', 'e']]],
        },
        {
            name: 'under the last card lands after its cell',
            id: 'b',
            above: 'e',
            rows: [
                [['a'], ['c']],
                [['d', 'e'], ['b']],
            ],
        },
        {
            name: 'moving later lands after the card it follows, in that row',
            id: 'a',
            above: 'c',
            rows: [[['b'], ['c'], ['a']], [['d', 'e']]],
        },
    ];
    for (const { name, id, above, rows } of drops) {
        test(`a drop ${name}, wherever the pointer is across the card`, () => {
            const state = board();
            for (const col of [1, 10, 19]) {
                assert.deepEqual(dropAt(state, id, col, under(state, above)).rows, rows);
            }
        });
    }

    test('a drop over the first card lands first, and one on its own place moves nothing', () => {
        const state = board();
        assert.deepEqual(dropAt(state, 'c', 10, 0).rows, [[['c'], ['a'], ['b']], [['d', 'e']]]);
        const own = rectsOf(state, COLS, { column: true }).rects.c;
        for (const row of [own.row - GAP / 2, own.row, own.row + own.h - 0.5, own.row + own.h]) {
            assert.equal(dropAt(state, 'c', 10, row), state, `row ${row}`);
        }
    });

    for (const [name, make] of [
        ['cards of one height', board],
        ['a tall card first', tallFirst],
        ['a tall card last', tallLast],
    ] as const) {
        test(`${name}: a lower point never lands a card earlier, and every place can be reached`, () => {
            const state = make();
            const order = readingOrder(state.rows);
            const { height } = rectsOf(state, COLS, { column: true });
            for (const id of order) {
                const places: number[] = [];
                for (let row = -1; row <= height + 1; row += 0.5) {
                    places.push(readingOrder(dropAt(state, id, 10, row).rows).indexOf(id));
                }
                assert.deepEqual(
                    places,
                    places.toSorted((p, q) => p - q),
                    id,
                );
                assert.deepEqual(
                    [...new Set(places)],
                    order.map((_, i) => i),
                    id,
                );
            }
        });
    }

    test('a tall card dragged down lands after each short card in turn', () => {
        const state = tallFirst();
        for (const [above, rows] of [
            ['p', [[['p'], ['tall']], [['q']], [['r']]]],
            ['q', [[['p']], [['q'], ['tall']], [['r']]]],
            ['r', [[['p']], [['q']], [['r'], ['tall']]]],
        ] as const) {
            assert.deepEqual(dropAt(state, 'tall', 10, under(state, above)).rows, rows, above);
        }
    });

    test('the target holds until the pointer is well past the middle of a card', () => {
        const state = board();
        const first = rectsOf(state, COLS, { column: true }).rects.a;
        const middle = first.row + first.h / 2;
        const before = columnTarget(state, 'e', { col: 10, row: middle - 0.25 }, null, COLS);
        assert.deepEqual(before, { type: 'cell', row: 0, index: 0 });
        const near = columnTarget(state, 'e', { col: 10, row: middle + 0.25 }, before, COLS);
        assert.deepEqual(near, before, 'a quarter cell past the middle holds');
        const past = columnTarget(state, 'e', { col: 10, row: middle + 1 }, before, COLS);
        assert.deepEqual(past, { type: 'cell', row: 0, index: 1 });
        assert.deepEqual(columnTarget(state, 'e', { col: 10, row: middle + 1 }, past, COLS), past);
    });
});

describe('step', () => {
    const steps: { name: string; id: string; dir: -1 | 1; rows: string[][][] }[] = [
        { name: 'the first card moving earlier stays', id: 'chart', dir: -1, rows: MIXED_ROWS },
        { name: 'the last card moving later stays', id: 't2b', dir: 1, rows: MIXED_ROWS },
        {
            name: 'a card trades places inside its stack',
            id: 's1',
            dir: 1,
            rows: [[['chart'], ['s2', 's1']], ...MIXED_ROWS.slice(1)],
        },
        {
            name: 'a card at the foot of a stack moving later lands after the next cell',
            id: 's2',
            dir: 1,
            rows: [[['chart'], ['s1']], [['bars'], ['s2'], ['note']], MIXED_ROWS[2]],
        },
        {
            name: 'a card at the top of a stack moving earlier lands before the cell before',
            id: 's1',
            dir: -1,
            rows: [[['s1'], ['chart'], ['s2']], ...MIXED_ROWS.slice(1)],
        },
        {
            name: 'a card trades places with the next cell',
            id: 'chart',
            dir: 1,
            rows: [[['s1', 's2'], ['chart']], ...MIXED_ROWS.slice(1)],
        },
        {
            name: 'a first cell moving earlier lands before the last cell of the row before',
            id: 'bars',
            dir: -1,
            rows: [[['chart'], ['bars'], ['s1', 's2']], [['note']], MIXED_ROWS[2]],
        },
        {
            name: 'a last cell moving later lands after the first cell of the row after',
            id: 'note',
            dir: 1,
            rows: [MIXED_ROWS[0], [['bars']], [['t2a'], ['note'], ['t2b']]],
        },
    ];
    for (const { name, id, dir, rows } of steps) {
        test(name, () => {
            const state = mixed();
            const next = step(state, id, dir);
            assert.deepEqual(next.rows, rows);
            if (rows === MIXED_ROWS) assert.equal(next, state);
        });
    }

    // Every press away from the board's ends moves the card past one card
    // inside its stack, or past the whole adjacent cell, and every other pair
    // keeps its order.
    test('every press moves a card one place in reading order', () => {
        const state = mixed();
        const before = readingOrder(state.rows);
        const cellOf = new Map(state.rows.flat().flatMap((cell) => cell.map((id) => [id, cell])));
        let checked = 0;
        for (const id of before) {
            for (const dir of [-1, 1] as const) {
                const i = before.indexOf(id);
                const neighbour = before[i + dir];
                if (neighbour === undefined) continue;
                const own = cellOf.get(id);
                const crossed = own?.includes(neighbour) ? [neighbour] : cellOf.get(neighbour);
                const after = readingOrder(step(state, id, dir).rows);
                const label = `${id} ${dir}`;
                assert.equal(after.indexOf(id) - i, dir * (crossed?.length ?? 0), label);
                assert.deepEqual(
                    after.filter((o) => o !== id),
                    before.filter((o) => o !== id),
                    label,
                );
                checked++;
            }
        }
        assert.equal(checked, 12);
    });
});

describe('gather', () => {
    const turnOne = ['chart', 's1', 's2', 'bars', 'note'];
    const boards: { name: string; state: () => RowsState; rows: string[][][] }[] = [
        {
            name: 'scattered cards of a turn land together at the first of them',
            state: () => moveTo(mixed(), 'note', { type: 'row', index: 3 }),
            rows: MIXED_ROWS,
        },
        {
            name: 'a card of another turn before the first keeps its row ahead of them',
            state: () => moveTo(mixed(), 't2b', { type: 'cell', row: 0, index: 0 }),
            rows: [[['t2b']], ...MIXED_ROWS.slice(0, 2), [['t2a']]],
        },
    ];
    for (const { name, state, rows } of boards) {
        test(name, () => {
            const once = gather(state(), turnOne, ctx);
            assert.deepEqual(once.rows, rows);
            assert.deepEqual(gather(once, turnOne, ctx).rows, once.rows, 'idempotent');
            assert.deepEqual(readingOrder(once.rows).toSorted(), Object.keys(once.size).toSorted());
        });
    }
});
