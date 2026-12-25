import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
    estimatedHeight,
    heightRange,
    isSparkline,
    keyNumberSpan,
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

test('a fresh chart of many vertical bars starts no narrower than it reads', () => {
    const categories = Array.from({ length: 20 }, (_, i) => `${2000 + i}`);
    const bars: Widget = {
        kind: 'chart',
        chartType: 'bar',
        id: 'b',
        title: 'Aid by year',
        categories,
        series: [{ label: 'Aid', values: categories.map((_, i) => i) }],
    };
    const resolved = resolveCardView(bars, undefined);

    assert.equal(spawnSpan(bars, resolved).w, widthRange(bars, resolved.view).min);
});

test('a fresh note takes the rows its text wraps to', () => {
    const rows = (body: string) => spawnSpan({ ...note, body }, resolveCardView(note, undefined)).h;

    // A 14 px title and 16 px gap over 14.4 px lines, in 34 px of card edges.
    assert.equal(rows('Read this.'), 5);
    assert.equal(rows('One\n\nthree\nfour\nfive\nsix'), 8);
    // A link wider than the note breaks over 8 lines, or 162 px of card.
    assert.equal(rows(`https://example.org/${'x'.repeat(250)}`), 9);
});

test('a table is read once, however many widths its height is asked at', () => {
    const source = table(['Country', 'Aid'], [['Kenya', '1,200']]);
    let reads = 0;
    const counted = Object.defineProperty({ ...source }, 'rows', {
        enumerable: true,
        get: () => {
            reads += 1;

            return source.rows;
        },
    }) as TableWidget;
    const resolved = resolveCardView(counted, undefined);
    const readsAt = (w: number) => {
        reads = 0;
        estimatedHeight(counted, resolved, w);

        return reads;
    };
    const first = readsAt(22);

    // The empty-table check reads the rows each time, and no cell of them.
    assert.ok(first > 1);
    assert.equal(readsAt(30), 1);
});

// The rows Chrome lays out for a recorded key number at each width. At 14 cells
// the title gives way to the three head buttons, and a long source wraps beside
// the Built with mark.
const LAID_OUT: [title: string, source: string, rows: Record<number, number>][] = [
    ['ODA, 2023', 'World Development Indicators', { 12: 9, 14: 8, 18: 8 }],
    [
        'Kenya health spending per person, 2023',
        'World Development Indicators',
        { 12: 10, 14: 9, 16: 9, 18: 8 },
    ],
    [
        'Domestic general government health expenditure share of general government expenditure in Kenya, 2023',
        'World Health Organization (WHO)',
        { 12: 13, 14: 12, 16: 11, 18: 10, 26: 10 },
    ],
];

const sourced = (label: string, sourceName: string, leftOut?: string[]): KeyNumberWidget => ({
    ...stat,
    label,
    info: {
        label: sourceName,
        sourceId: null,
        sourceName,
        sourceCount: 1,
        indicatorCount: 1,
        years: null,
        unit: null,
        licence: null,
        dataThrough: null,
        lastRefreshed: null,
        leftOut,
    },
});
const LONG_SOURCE =
    'Joint Report on Multilateral Development Banks’ Climate Finance, with the annexes for low-income economies, 2024';
const rowsAt = (widget: Widget, w: number) =>
    estimatedHeight(widget, resolveCardView(widget, undefined), w);

for (const [title, source, rows] of LAID_OUT) {
    test(`a key number titled "${title.slice(0, 24)}…" is estimated at the rows it lays out to`, () => {
        const card = sourced(title, source);

        for (const [w, h] of Object.entries(rows)) {
            assert.equal(rowsAt(card, Number(w)), h, `at ${w} cells`);
        }
    });
}

test('a key number is estimated taller by each line its source, caption, caution and note take', () => {
    const plain = sourced('Aid', 'OECD DAC2A');
    const longName = sourced(
        'Aid',
        'World Bank International Debt Statistics (IDS) for developing countries',
    );
    const caption = {
        ...plain,
        unit: 'US Dollar at constant 2023 prices',
        period: '2015–2024',
    };
    const gap = ['No value for Kenya, Uganda or Tanzania in the latest year of the period'];

    assert.equal(rowsAt(plain, 14), 8);
    // Three source lines beside the mark at 14 cells, and two at 18.
    assert.equal(rowsAt(longName, 14), 10);
    assert.equal(rowsAt(longName, 18), 9);
    assert.equal(rowsAt(caption, 14), 9);
    assert.equal(rowsAt(caption, 18), 8);
    // A caution wraps at every width, and a note under 18 cells, from where it is cut to one line.
    const noted: KeyNumberWidget = {
        ...plain,
        info: {
            ...plain.info!,
            warnings: [{ code: 'some_note', severity: 'info', detail: gap[0] }],
        },
    };

    assert.equal(rowsAt(sourced('Aid', 'OECD DAC2A', gap), 14), 10);
    assert.equal(rowsAt(sourced('Aid', 'OECD DAC2A', gap), 18), 10);
    assert.equal(rowsAt(noted, 14), 10);
    assert.equal(rowsAt(noted, 18), 9);
    // Each caution takes its own lines.
    assert.equal(rowsAt(sourced('Aid', 'OECD DAC2A', [gap[0]!, `${gap[0]!} shown`]), 18), 12);
    // A long source takes its lines under a caution too.
    assert.equal(rowsAt(sourced('Aid', LONG_SOURCE, gap), 14), 12);
    assert.equal(rowsAt(sourced('Aid', LONG_SOURCE, gap), 18), 12);
});

test('a key number starts at the wider width when its source makes it more than a row taller', () => {
    const [title, source] = LAID_OUT[2];
    const start = (sourceName: string) => {
        const card = sourced(title, sourceName);

        return spawnSpan(card, resolveCardView(card, undefined));
    };

    assert.equal(keyNumberSpan(title).w, 14);
    assert.deepEqual(start(source), { w: 18, h: 10 });
    assert.equal(start('OECD').w, 14);
});

test('a chart yields one table object across calls, and a table is its own', () => {
    assert.equal(tableOf(chart), tableOf(chart));
    assert.equal(tableOf(chart).series, true);
    assert.equal(tableOf(kenya), kenya);
});

const WIDTHS: [name: string, widget: Widget, view: CardView | null, min: number, max: number][] = [
    ['a line chart', chart, 'chart-line', 16, 38],
    ['vertical bars of 3 categories', bars(3), 'chart-bar', 16, 38],
    ['vertical bars of 20 categories', bars(20), 'chart-bar', 26, 38],
    ['vertical bars of 40 categories', bars(40), 'chart-bar', 34, 38],
    ['a ranking of 40 categories', { ...bars(40), horizontal: true }, 'chart-bar', 16, 38],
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

// Tidy narrows a key number to KEY_NUMBER_START_W at least, above the grip's
// minimum. Every other card's floor is its minimum.
const FLOORS: [name: string, widget: Widget, view: CardView | null, floor: number][] = [
    ['a key number', stat, null, 14],
    ['a line chart', chart, 'chart-line', 16],
    ['a note', note, null, 10],
];

for (const [name, widget, view, floor] of FLOORS) {
    test(`Tidy narrows ${name} to no fewer than ${floor} cells`, () => {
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
    ['a readable line asked for 40 stops at 38', chart, 40, 22, false, 38],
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
