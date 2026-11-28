import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
    heightIsDerived,
    heightIsFree,
    floorRange,
    gripRange,
    heightRange,
    isSparkline,
    resolveCardView,
    snapWidth,
    SPAN_DEFAULT,
    SPAN_MAX,
    SPAN_MIN,
    spawnSpan,
    tableOf,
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

test('every card but a stat card has a derived height, a table that cannot chart too', () => {
    const lone = table(['Country'], [['Kenya']]);

    assert.equal(resolveCardView(lone, undefined).view, null);
    assert.equal(heightIsDerived(lone, null), true);
    assert.equal(heightIsDerived(kenya, 'chart-table'), true);
    assert.equal(heightIsDerived(chart, 'chart-table'), true);
    assert.equal(heightIsDerived(stat, null), false);
});

test('the grip sets the height of a chart view at a ratio and of nothing else', () => {
    const ranking: ChartWidget = { ...chart, horizontal: true };

    assert.equal(heightIsFree('chart-bar', chart), true);
    assert.equal(heightIsFree('chart-line', chart), true);
    assert.equal(heightIsFree('chart-line', ranking), true);
    assert.equal(heightIsFree('chart-bar', ranking), false);
    assert.equal(heightIsFree('chart-table', chart), false);
    assert.equal(heightIsFree(null, null), false);
});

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
    // The grip stops at the stat span, or at a height a note already gave.
    assert.equal(gripRange(stat, null, 9).max, SPAN_MAX.key_number.h);
    assert.equal(gripRange(stat, null, 20).max, 20);
    assert.deepEqual(gripRange(kenya, null, 12), tableRange);
    // Each grip step floors a stat card's range at the rows its content
    // needs, even past the max taken at grab. Another kind's slot is never
    // floored, even with a need left from a stat card that held it.
    assert.deepEqual(floorRange(gripRange(stat, null, 9), { widget: stat, need: 12 }), {
        min: 12,
        max: SPAN_MAX.key_number.h,
    });
    assert.deepEqual(floorRange(gripRange(stat, null, 9), { widget: stat, need: 15 }), {
        min: 15,
        max: 15,
    });
    assert.deepEqual(floorRange(tableRange, { widget: kenya }), tableRange);
    assert.deepEqual(floorRange(tableRange, { widget: kenya, need: 15 }), tableRange);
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
    ['a key number', stat, null, 18, 26],
    ['a note', note, null, 10, 24],
];

for (const [name, widget, view, min, max] of WIDTHS) {
    test(`${name} reads from ${min} to ${max} cells wide`, () => {
        assert.deepEqual(widthRange(widget, view), { min, max });
    });
}

const SPARKS: [name: string, widget: Widget, view: CardView, w: number, spark: boolean][] = [
    ['a one-series line at 10 cells', chart, 'chart-line', 10, true],
    ['a one-series line at its readable minimum', chart, 'chart-line', 16, false],
    ['a one-series line of unknown width', chart, 'chart-line', 0, false],
    ['a two-series line at 10 cells', twoSeries, 'chart-line', 10, false],
    ['one-series bars at 10 cells', chart, 'chart-bar', 10, false],
    ['a one-series table at 10 cells', chart, 'chart-table', 10, false],
];

for (const [name, widget, view, w, spark] of SPARKS) {
    test(`${name} is ${spark ? '' : 'not '}a sparkline`, () => {
        assert.equal(isSparkline(widget, view, w), spark);
    });
}

// The grip's asked width from the card's width: a readable one-series line
// holds at 16 until the pointer is two cells under it, and a sparkline at
// 10 until it is two cells past.
const SNAPS: [name: string, widget: Widget, requested: number, from: number, w: number][] = [
    ['a readable line asked for 15 holds at 16', chart, 15, 16, 16],
    ['a readable line asked for 14 snaps to 10', chart, 14, 16, 10],
    ['a readable line asked for 40 stops at 34', chart, 40, 22, 34],
    ['a sparkline asked for 11 holds at 10', chart, 11, 10, 10],
    ['a sparkline asked for 12 snaps to 16', chart, 12, 10, 16],
    ['a sparkline asked for 20 takes 20', chart, 20, 10, 20],
    ['a two-series line asked for 10 holds at 16', twoSeries, 10, 16, 16],
];

for (const [name, widget, requested, from, w] of SNAPS) {
    test(name, () => {
        assert.equal(snapWidth(widget, 'chart-line', requested, from), w);
    });
}
