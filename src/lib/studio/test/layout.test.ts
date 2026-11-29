import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
    heightRange,
    isSparkline,
    resolveCardView,
    snapWidth,
    SPAN_DEFAULT,
    SPAN_MAX,
    SPAN_MIN,
    spawnSpan,
    tableOf,
    tidyFloor,
    widthRange,
    type CardView,
} from '../../../components/organisms/Studio/canvas/layout.ts';
import type {
    ChartWidget,
    KeyNumberWidget,
    TableWidget,
    TextWidget,
    Widget,
} from '../../chat/widgets.ts';
import { FITTED_ROWS_MAX } from '../chartFit.ts';
import { tableDisplay, tableRows, tableWidthCells } from '../tableFit.ts';

const table = (columns: string[], rows: string[][]): TableWidget => ({
    kind: 'table',
    id: 't',
    title: 'Aid to health',
    columns,
    rows,
});

const kenya = table(
    ['Country', '2022'],
    [
        ['Kenya', '5.10'],
        ['Uganda', '4.20'],
        ['Tanzania', '3.80'],
    ],
);

const chart: ChartWidget = {
    kind: 'chart',
    id: 'c',
    chartType: 'bar',
    title: 'Aid to health',
    unit: 'US$',
    categories: ['2020', '2021', '2022'],
    series: [{ label: 'Kenya', values: [1, 2, 3] }],
};

const stat: KeyNumberWidget = { kind: 'key_number', id: 'k', label: 'Aid', value: '5' };

const note: TextWidget = { kind: 'text', id: 'n', title: 'Note', body: 'Read this.' };

const bars = (categories: number): ChartWidget => ({
    ...chart,
    categories: Array.from({ length: categories }, (_, at) => `${2000 + at}`),
    series: [{ label: 'Kenya', values: Array.from({ length: categories }, () => 1) }],
});

const twoSeries: ChartWidget = {
    ...chart,
    chartType: 'line',
    series: [
        { label: 'Kenya', values: [1, 2, 3] },
        { label: 'Uganda', values: [3, 2, 1] },
    ],
};

test('the height range follows the kind the card reads as', () => {
    const tableRange = { min: SPAN_MIN.table.h, max: FITTED_ROWS_MAX };
    // A chart's own band bounds its height, down to a sparkline's.
    const chartRange = { min: 1, max: FITTED_ROWS_MAX };

    assert.deepEqual(heightRange(chart, 'chart-table'), tableRange);
    assert.deepEqual(heightRange(kenya, null), tableRange);
    assert.deepEqual(heightRange(kenya, 'chart-bar'), chartRange);
    assert.deepEqual(heightRange(stat, null), {
        min: SPAN_MIN.key_number.h,
        max: FITTED_ROWS_MAX,
    });
});

test('a fresh table spawns at its estimated width and rows', () => {
    const display = tableDisplay(kenya);
    const w = Math.max(tableWidthCells(display), SPAN_DEFAULT.table.w);

    assert.deepEqual(spawnSpan(kenya, resolveCardView(kenya, undefined)), {
        w,
        h: tableRows({ widget: kenya, widthCells: w, display }),
    });
});

test('a fresh table spawns within the span limits, and an empty one at the default', () => {
    const wide = table(
        Array.from({ length: 12 }, (_, at) => `Column heading ${at}`),
        [Array.from({ length: 12 }, () => '1,234,567.89')],
    );
    const empty = table([], []);

    assert.equal(spawnSpan(wide, resolveCardView(wide, undefined)).w, SPAN_MAX.table.w);
    assert.deepEqual(spawnSpan(empty, resolveCardView(empty, undefined)), SPAN_DEFAULT.table);
});

test('a chart yields one table object across calls, and a table is its own', () => {
    assert.equal(tableOf(chart), tableOf(chart));
    assert.equal(tableOf(chart).series, true);
    assert.equal(tableOf(kenya), kenya);
});

const WIDTHS: [name: string, widget: Widget, view: CardView | null, min: number, max: number][] = [
    ['a line chart', chart, 'chart-line', 16, 34],
    ['vertical bars of 3 categories', bars(3), 'chart-bar', 16, 34],
    ['vertical bars of 20 categories', bars(20), 'chart-bar', 26, 34],
    ['vertical bars of 40 categories', bars(40), 'chart-bar', 34, 34],
    ['a ranking of 40 categories', { ...bars(40), horizontal: true }, 'chart-bar', 16, 34],
    ['a chart as a table', chart, 'chart-table', 16, 34],
    ['a table that cannot chart', table(['Country'], [['Kenya']]), null, 16, 34],
    ['a key number', stat, null, 12, 26],
    ['a note', note, null, 10, 24],
];

for (const [name, widget, view, min, max] of WIDTHS) {
    test(`${name} reads from ${min} to ${max} cells wide`, () => {
        assert.deepEqual(widthRange(widget, view), { min, max });
    });
}

// Tidy stops a key number where its foot still sits on one line, above the
// grip's minimum. Every other card's floor is its minimum.
const FLOORS: [name: string, widget: Widget, view: CardView | null, floor: number][] = [
    ['a key number', stat, null, 18],
    ['a line chart', chart, 'chart-line', 16],
    ['a note', note, null, 10],
];

for (const [name, widget, view, floor] of FLOORS) {
    test(`Tidy narrows ${name} to ${floor} cells at most`, () => {
        assert.equal(tidyFloor(widget, view), floor);
    });
}

const SPARKS: [
    name: string,
    widget: Widget,
    view: CardView,
    w: number,
    noted: boolean,
    spark: boolean,
][] = [
    ['a one-series line at 10 cells', chart, 'chart-line', 10, false, true],
    ['a noted one-series line at 10 cells', chart, 'chart-line', 10, true, false],
    ['a one-series line at its readable minimum', chart, 'chart-line', 16, false, false],
    ['a one-series line of unknown width', chart, 'chart-line', 0, false, false],
    ['a two-series line at 10 cells', twoSeries, 'chart-line', 10, false, false],
    ['one-series bars at 10 cells', chart, 'chart-bar', 10, false, false],
    ['a one-series table at 10 cells', chart, 'chart-table', 10, false, false],
];

for (const [name, widget, view, w, noted, spark] of SPARKS) {
    test(`${name} is ${spark ? '' : 'not '}a sparkline`, () => {
        assert.equal(isSparkline(widget, view, w, noted), spark);
    });
}

// The grip's asked width against the card's width. A readable one-series line
// holds at 16 until the pointer is two cells under it, and a sparkline holds
// at 10 until the pointer reaches 16. A noted line holds at 16.
const SNAPS: [
    name: string,
    widget: Widget,
    requested: number,
    from: number,
    noted: boolean,
    w: number,
][] = [
    ['a readable line asked for 15 holds at 16', chart, 15, 16, false, 16],
    ['a readable line asked for 14 snaps to 10', chart, 14, 16, false, 10],
    ['a readable line asked for 40 stops at 34', chart, 40, 22, false, 34],
    ['a sparkline asked for 11 holds at 10', chart, 11, 10, false, 10],
    ['a sparkline asked for 15 holds at 10', chart, 15, 10, false, 10],
    ['a sparkline asked for 16 takes 16', chart, 16, 10, false, 16],
    ['a sparkline asked for 20 takes 20', chart, 20, 10, false, 20],
    ['a two-series line asked for 10 holds at 16', twoSeries, 10, 16, false, 16],
    ['a noted line asked for 14 holds at 16', chart, 14, 16, true, 16],
    ['a noted line asked for 1 holds at 16', chart, 1, 16, true, 16],
    ['a noted line saved at 10 asked for 12 takes 16', chart, 12, 10, true, 16],
];

for (const [name, widget, requested, from, noted, w] of SNAPS) {
    test(name, () => {
        assert.equal(snapWidth(widget, 'chart-line', requested, from, noted), w);
    });
}

// During a drag the card's width after one move is the `from` of the next, so a
// pointer held still must leave the width where the first move put it.
test('a pointer held at one width settles the grip after one move', () => {
    for (const noted of [false, true]) {
        for (const start of [16, 10]) {
            for (let requested = 8; requested <= 18; requested++) {
                const first = snapWidth(chart, 'chart-line', requested, start, noted);
                let w = first;
                for (let i = 0; i < 4; i++) {
                    w = snapWidth(chart, 'chart-line', requested, w, noted);
                    assert.equal(w, first, `asked for ${requested} from ${start}, ${noted}`);
                }
            }
        }
    }
});
