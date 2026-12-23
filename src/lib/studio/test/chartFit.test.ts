/**
 * `chartFit.ts`: a chart card's height in cells from its shape and chrome,
 * and how a ranking's category names wrap. The px figures were
 * measured at a 23.390625 px cell on a 22-cell card.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import type { ChartWidget } from '../../chat/widgets.ts';
import {
    CARD_BORDERS,
    FIT_SLACK,
    LABEL_LINE_HEIGHT,
    LABEL_LINES,
    PITCH_MAX,
    PITCH_MIN,
    PLOT_RATIO,
    RATIO_MAX,
    RATIO_MIN,
    ROW_PITCH,
    SPARK_SHAPE,
    estimatedFlex,
    estimatedRows,
    fittedRows,
    flexRows,
    labelFontSize,
    pitchFloor,
    plotHeight,
    plotShape,
    shapeForRows,
    wrapLabel,
    type PlotMetrics,
    type PlotShape,
} from '../chartFit.ts';

const CELL = 23.390625;
const PLOT_WIDTH = 475;

const chart = (categories: number, series: number, horizontal: boolean): ChartWidget => ({
    kind: 'chart',
    id: 'fit_1',
    chartType: 'bar',
    title: 'External debt service by creditor',
    categories: Array.from({ length: categories }, (_, index) => `Creditor ${index}`),
    series: Array.from({ length: series }, (_, index) => ({ label: `S${index}`, values: [] })),
    horizontal,
});

const fitted = (shape: PlotShape, chrome: number, band: number, cell = CELL, width = PLOT_WIDTH) =>
    fittedRows({
        chrome,
        plot: plotHeight(shape, { plotWidth: width, band, cell }),
        cell,
        shape,
    });

test('the view decides the shape: rows for the bars of a horizontal chart only', () => {
    const ranking = chart(24, 1, true);

    assert.deepEqual(plotShape(ranking, false), { kind: 'rows', rows: 24, pitch: ROW_PITCH });
    assert.deepEqual(plotShape(ranking, true), { kind: 'ratio', ratio: PLOT_RATIO });
    assert.deepEqual(plotShape(chart(24, 1, false), false), { kind: 'ratio', ratio: PLOT_RATIO });
});

// A card's own shape replaces the default in its view, and a stored one
// outside its band is read at the nearer end.
const OWN_SHAPES: [
    name: string,
    horizontal: boolean,
    line: boolean,
    own: number,
    shape: PlotShape,
][] = [
    ['a ratio inside the band', false, false, 2, { kind: 'ratio', ratio: 2 }],
    ['a ratio taller than the band', false, false, 1, { kind: 'ratio', ratio: RATIO_MIN }],
    ['a ratio flatter than the band', true, true, 3, { kind: 'ratio', ratio: RATIO_MAX }],
    ['a pitch inside the band', true, false, 1.2, { kind: 'rows', rows: 24, pitch: 1.2 }],
    ['a pitch under the band', true, false, 0.5, { kind: 'rows', rows: 24, pitch: PITCH_MIN }],
    ['a pitch over the band', true, false, 2, { kind: 'rows', rows: 24, pitch: PITCH_MAX }],
];

for (const [name, horizontal, line, own, shape] of OWN_SHAPES) {
    test(`a card's own shape: ${name}`, () => {
        const ranking = shape.kind === 'rows';

        assert.deepEqual(
            plotShape(
                chart(24, 1, horizontal),
                line,
                ranking ? undefined : own,
                ranking ? own : undefined,
            ),
            shape,
        );
    });
}

const fitOf = (shape: PlotShape, metrics: PlotMetrics) =>
    fittedRows({
        chrome: metrics.chrome,
        plot: plotHeight(shape, metrics),
        cell: metrics.cell,
        shape,
    });

// Chrome, plot width and band at cells from 14 to 30 px, stepping the chrome
// through fractions of a cell so that some case sits on a rounding boundary.
const metricsGrid = (): PlotMetrics[] => {
    const grid: PlotMetrics[] = [];

    for (const cell of [14, 20, CELL, 30]) {
        for (const widthCells of [10, 16, 22, 34]) {
            for (let step = 0; step < 10; step += 1) {
                grid.push({
                    chrome: (6.03 + step * 0.13) * cell,
                    plotWidth: (widthCells - 1.7) * cell,
                    band: 2.8 * cell,
                    cell,
                });
            }
        }
    }

    return grid;
};

const SHAPES: [name: string, shape: PlotShape, floor: number][] = [
    ['a ratio chart', { kind: 'ratio', ratio: PLOT_RATIO }, PITCH_MIN],
    ['a 3-row ranking', { kind: 'rows', rows: 3, pitch: ROW_PITCH }, pitchFloor(1)],
    ['a 24-row ranking', { kind: 'rows', rows: 24, pitch: ROW_PITCH }, pitchFloor(1)],
    ['a ranking whose names wrap', { kind: 'rows', rows: 24, pitch: ROW_PITCH }, pitchFloor(2)],
    ['a ranking of four-line names', { kind: 'rows', rows: 6, pitch: ROW_PITCH }, pitchFloor(4)],
];

for (const [name, shape, floor] of SHAPES) {
    test(`${name} takes every height in its flex, and an end past it`, () => {
        for (const metrics of metricsGrid()) {
            const flex = flexRows(shape, metrics, floor);

            assert.ok(flex.min <= flex.ideal && flex.ideal <= flex.max);

            for (let h = flex.min - 3; h <= flex.max + 3; h += 1) {
                const asked = shapeForRows(shape, h, metrics, floor);
                const label = `${name}, h ${h}, ${JSON.stringify(metrics)}`;

                assert.equal(
                    fitOf(asked, metrics),
                    Math.min(Math.max(h, flex.min), flex.max),
                    label,
                );

                if (asked.kind === 'ratio') {
                    assert.ok(asked.ratio >= RATIO_MIN && asked.ratio <= RATIO_MAX, label);
                } else if (asked.kind === 'rows') {
                    assert.ok(
                        asked.pitch >= floor && asked.pitch <= Math.max(PITCH_MAX, floor),
                        label,
                    );
                }
            }
        }
    });

    test(`${name}'s flex does not depend on the shape it has`, () => {
        const metrics = {
            chrome: 7.3 * CELL,
            plotWidth: 20.3 * CELL,
            band: 2.8 * CELL,
            cell: CELL,
        };
        const others: PlotShape[] =
            shape.kind === 'ratio'
                ? [
                      { kind: 'ratio', ratio: RATIO_MIN },
                      { kind: 'ratio', ratio: RATIO_MAX },
                  ]
                : shape.kind === 'rows'
                  ? [
                        { ...shape, pitch: PITCH_MIN },
                        { ...shape, pitch: PITCH_MAX },
                    ]
                  : [];

        for (const other of others) {
            assert.deepEqual(flexRows(other, metrics, floor), flexRows(shape, metrics, floor));
        }
    });
}

test('a ranking whose names wrap cannot be pressed under two label lines a row', () => {
    const shape: PlotShape = { kind: 'rows', rows: 24, pitch: ROW_PITCH };
    const metrics = { chrome: 7 * 20, plotWidth: 400, band: 56, cell: 20 };
    const plain = flexRows(shape, metrics, pitchFloor(1));
    const wrapped = flexRows(shape, metrics, pitchFloor(2));
    const pressed = shapeForRows(shape, plain.min, metrics, pitchFloor(2));

    assert.ok(wrapped.min > plain.min);
    assert.equal(wrapped.max, plain.max);
    assert.equal(fitOf(pressed, metrics), wrapped.min);
});

test('a sparkline has one height whatever is asked of it', () => {
    const metrics = { chrome: 3 * 20, plotWidth: 160, band: 0, cell: 20 };
    const flex = flexRows(SPARK_SHAPE, metrics);

    assert.equal(flex.min, flex.max);
    assert.equal(flex.ideal, flex.max);
    assert.deepEqual(shapeForRows(SPARK_SHAPE, flex.max + 4, metrics), SPARK_SHAPE);
    assert.ok(
        flex.max < fitOf({ kind: 'ratio', ratio: RATIO_MAX }, { ...metrics, plotWidth: 300 }),
    );
});

// Chrome and value-axis band in px at the 23.390625 px cell, the chrome less
// the 2 px of border the fit counts as a share of the cell.
const MEASURED: [
    name: string,
    widget: ChartWidget,
    line: boolean,
    chrome: number,
    band: number,
    cells: number,
][] = [
    ['24-row ranking', chart(24, 1, true), false, 169.703125, 60, 34],
    ['10-row ranking', chart(10, 1, true), false, 169.703125, 60, 20],
    ['four-series line chart', chart(22, 4, false), true, 195.4375, 0, 20],
];

for (const [name, widget, line, chrome, band, cells] of MEASURED) {
    test(`a measured ${name} takes ${cells} cells`, () => {
        assert.equal(fitted(plotShape(widget, line), chrome + CARD_BORDERS * CELL, band), cells);
    });

    test(`the ${name} spawns within two cells of its fit`, () => {
        assert.ok(Math.abs(estimatedRows(widget, line, 22) - cells) <= 2);
    });
}

test('a chart is estimated with the lines its long names wrap to', () => {
    const programme = (at: number) =>
        `Bureau of Population, Refugees and Migration, United States Department of State, programme ${at}`;
    const named = (name: (at: number) => string): ChartWidget => {
        const base = chart(22, 4, false);

        return { ...base, series: base.series.map((s, at) => ({ ...s, label: name(at) })) };
    };
    const ranked = (name: (at: number) => string): ChartWidget => ({
        ...chart(6, 1, true),
        categories: Array.from({ length: 6 }, (_, at) => name(at)),
    });
    const extra = (long: ChartWidget, short: ChartWidget, line: boolean) =>
        estimatedRows(long, line, 22) - estimatedRows(short, line, 22);

    // Two legend rows of three 13 px lines and a gap, 75 px over the one line.
    assert.equal(extra(named(programme), named(String), true), 4);
    // Names on one line each keep the one-line budget.
    assert.equal(
        extra(
            named((at) => `Country ${at}`),
            named(String),
            true,
        ),
        0,
    );
    // Six rows of three 9.6 px lines and a 4 px gap, 1.64 cells, in place of six cells.
    assert.equal(extra(ranked(programme), ranked(String), false), 4);
});

test('a chart is estimated at the least height the page measures', () => {
    const source = (sourceName: string, more: object = {}) =>
        ({ sourceName, sourceCount: 1, indicatorCount: 1, ...more }) as ChartWidget['info'];
    const least = (widget: ChartWidget, line: boolean, w: number) =>
        estimatedFlex(widget, line, w).min;
    const line = {
        ...chart(26, 1, false),
        title: 'OECD headline ODA from Group of Seven, 2000 to 2025',
        info: source('OECD headline ODA (net flows to 2017, grant equivalents from 2018)'),
    };

    // Its title and source take two lines each at 22 cells, 6.45 cells of chrome.
    assert.equal(least(line, true, 22), 13);
    assert.equal(least({ ...line, title: 'ODA', info: source('OECD DAC1') }, true, 22), 12);

    // One line each, 5.03 cells of chrome.
    const ranking = (rows: number, more?: object) => ({
        ...chart(rows, 1, true),
        title: 'G7 member ODA (grant equivalents), 2025',
        info: source('OECD DAC1', more),
    });

    assert.equal(least(ranking(7), false, 28), 14);
    assert.equal(least(ranking(10), false, 28), 16);
    assert.equal(least(ranking(7, { leftOut: ['No figures for Italy.'] }), false, 28), 15);

    // Under a left-out line a source takes the lines its name wraps to.
    const named = (sourceName: string) => ({
        ...ranking(7),
        info: source(sourceName, { leftOut: ['No figures for Italy.'] }),
    });

    assert.equal(least(named('Multilateral development banks '.repeat(5)), false, 28), 16);
});

test('a ranking plot is one pitch per row plus the band; a ratio plot follows its width', () => {
    assert.equal(
        plotHeight(
            { kind: 'rows', rows: 10, pitch: ROW_PITCH },
            { plotWidth: 475, band: 60, cell: 20 },
        ),
        10 * ROW_PITCH * 20 + 60,
    );
    assert.equal(
        plotHeight({ kind: 'ratio', ratio: 2 }, { plotWidth: 475, band: 60, cell: 20 }),
        237.5,
    );
});

test('a ranking rounds up past the slack, and not within it', () => {
    const shape: PlotShape = { kind: 'rows', rows: 10, pitch: ROW_PITCH };
    const rows = (cells: number) => fittedRows({ chrome: 0, plot: cells * 20, cell: 20, shape });

    assert.equal(rows(20), 20);
    assert.equal(rows(20 + FIT_SLACK / 2), 20, 'whole-px rounding does not cost a cell');
    assert.equal(rows(20 + FIT_SLACK * 2), 21, 'a row is never squeezed below its pitch');
    assert.equal(rows(20.5), 21);
});

test('a ratio plot rounds to the nearest cell', () => {
    const shape: PlotShape = { kind: 'ratio', ratio: PLOT_RATIO };
    const rows = (cells: number) => fittedRows({ chrome: 0, plot: cells * 20, cell: 20, shape });

    assert.equal(rows(19.4), 19);
    assert.equal(rows(19.6), 20);
});

const RANKING: PlotShape = { kind: 'rows', rows: 10, pitch: ROW_PITCH };
const RATIO: PlotShape = { kind: 'ratio', ratio: PLOT_RATIO };

// A height that already fits is kept. Any other gives way to the canonical
// one, which is also the answer for a card with no height yet.
const KEPT: [
    name: string,
    shape: PlotShape,
    need: number,
    current: number | undefined,
    cells: number,
][] = [
    ['a ranking on its need keeps 20', RANKING, 20.09, 20, 20],
    ['a ranking a cell over its need keeps 21', RANKING, 20.09, 21, 21],
    ['a ranking with no height takes the canonical 20', RANKING, 20.09, undefined, 20],
    ['a ranking short of its need leaves 20', RANKING, 20.3, 20, 21],
    ['a ranking far from its need takes the canonical 35', RANKING, 34.3, 14, 35],
    ['a ratio card under its need keeps 19', RATIO, 19.5, 19, 19],
    ['a ratio card over its need keeps 20', RATIO, 19.5, 20, 20],
    ['a ratio card with no height takes the canonical 20', RATIO, 19.5, undefined, 20],
    ['a ratio card well under its need leaves 18', RATIO, 19.5, 18, 20],
    ['a ratio card well over its need leaves 21', RATIO, 19.5, 21, 20],
    ['a ratio card past the band leaves 19', RATIO, 19.65, 19, 20],
];

for (const [name, shape, need, current, cells] of KEPT) {
    test(name, () => {
        assert.equal(fittedRows({ chrome: 0, plot: need * 20, cell: 20, shape, current }), cells);
    });
}

// The design cell. `scale` is the live cell over it.
const GRID_CELL = 20;

test('two label lines fit the default pitch and the floor of names that wrap, at every scale', () => {
    for (const scale of [0.5, 0.7, 1, 1.16953125, 1.5, 2]) {
        const lines = LABEL_LINES * LABEL_LINE_HEIGHT * labelFontSize(scale);

        assert.ok(lines <= ROW_PITCH * GRID_CELL * scale, `scale ${scale}`);
        assert.ok(lines <= pitchFloor(2) * GRID_CELL * scale + 1e-9, `scale ${scale}`);
        assert.ok(lines > pitchFloor(1) * GRID_CELL * scale, `scale ${scale}`);
    }
});

// Chrome, band and plot width all scale with the cell. The chrome steps
// through a cell in twentieths so that some case sits close under a rounding
// boundary, where a length that did not scale would tip the small cells over.
test('the height in cells does not depend on the cell size', () => {
    const shapes: [PlotShape, bandCells: number][] = [
        [{ kind: 'rows', rows: 24, pitch: ROW_PITCH }, 2.8],
        [{ kind: 'ratio', ratio: PLOT_RATIO }, 0],
    ];

    for (const [shape, bandCells] of shapes) {
        for (let step = 0; step < 20; step += 1) {
            const chromeCells = 7.02 + step * 0.05;
            const cells = new Set<number>();

            for (let cell = 14; cell <= 30; cell += 0.5) {
                cells.add(fitted(shape, chromeCells * cell, bandCells * cell, cell, 20.3 * cell));
            }

            assert.equal(
                cells.size,
                1,
                `${shape.kind}, chrome ${chromeCells}: ${[...cells].join(', ')}`,
            );
        }
    }
});

// A gutter that holds a fixed number of characters stands in for the canvas.
const within = (max: number) => (text: string) => text.length <= max;

test('a name that fits the gutter stays whole', () => {
    assert.equal(wrapLabel('Bondholders', within(30)), 'Bondholders');
});

test('a long name wraps at a word break', () => {
    assert.deepEqual(
        wrapLabel('International Bank for Reconstruction and Development', within(30)),
        ['International Bank for', 'Reconstruction and Development'],
    );
});

test('a name takes the lines it needs, and is cut with an ellipsis past a limit', () => {
    const name = 'Arab Bank for Economic Development in Africa and its partners';

    assert.deepEqual(wrapLabel(name, within(24)), [
        'Arab Bank for Economic',
        'Development in Africa',
        'and its partners',
    ]);

    const lines = wrapLabel(name, within(24), 2);

    assert.deepEqual(lines, ['Arab Bank for Economic', 'Development in Africa a…']);
    assert.ok(within(24)(lines[1]!));
});

test('a single word too long for the gutter is left whole', () => {
    assert.equal(wrapLabel('Bondholders', within(5)), 'Bondholders');
});
