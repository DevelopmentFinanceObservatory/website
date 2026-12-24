/**
 * `tableFit.ts`: the display table every caller builds, when it turns on its
 * side, where the unit goes, and the card's estimated width and height.
 */
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

import { readMetrics } from '../../../../motion-kit/fontMetrics.ts';
import type { CardData, CardInfo, TableWidget } from '../../chat/widgets.ts';
import { OUTFIT_ADVANCES, OUTFIT_CHARS } from '../outfitAdvances.ts';
import {
    rowPx,
    rowsShown,
    showControl,
    shownFit,
    TABLE_ROWS_COLLAPSED,
    TABLE_WIDTH_DEFAULT,
    tableDisplay,
    tableRows,
    tableUnit,
    tableWidthCells,
    transposed,
    unitFitsHeader,
} from '../tableFit.ts';
import { textWidth } from '../textFit.ts';

const FONTS = fileURLToPath(
    new URL('../../../../node_modules/@fontsource/outfit/files', import.meta.url),
);

const info = (unit: string | null): CardInfo => ({
    label: 'WorldDevelopmentIndicators · 1 indicator(s)',
    sourceId: null,
    sourceName: 'World Bank',
    sourceCount: 1,
    indicatorCount: 1,
    years: null,
    unit,
    licence: null,
    dataThrough: null,
    lastRefreshed: null,
});

type Fixture = Pick<
    TableWidget,
    'title' | 'columns' | 'rows' | 'namesColumn' | 'series' | 'info' | 'data' | 'source'
>;

const widget = (fields: Partial<Fixture> & Pick<Fixture, 'columns' | 'rows'>): Fixture => ({
    title: 'Health aid per person',
    info: info(null),
    ...fields,
});

// Health aid per person: periods down, one column per country.
const COUNTRIES = ['Nigeria', 'Ethiopia', 'Kenya', 'Tanzania', 'Uganda', 'Mozambique', 'Ghana'];
const periodsBySeries = (periods: number): Fixture =>
    widget({
        series: true,
        columns: ['Period', ...COUNTRIES],
        rows: Array.from({ length: periods }, (_, at) => [
            String(2020 + at),
            ...COUNTRIES.map((_, country) => `${(at + country + 2.25).toFixed(2)}`),
        ]),
    });

// A payload table: its headers are its data's column labels.
const recipients = (count: number, unit: string | null = null): Fixture =>
    widget({
        columns: ['Recipient', 'Value'],
        rows: Array.from({ length: count }, (_, at) => [`Country ${at}`, `${at}.5`]),
        info: info(unit),
        data: {
            columns: [
                { key: 'recipient', label: 'Recipient' },
                { key: 'value', label: 'Value' },
            ],
            rows: Array.from({ length: count }, (_, at) => [`Country ${at}`, at + 0.5]),
        },
    });

test('the committed advances are the ones the Outfit files carry', () => {
    for (const weight of [300, 400, 500, 700] as const) {
        const metrics = readMetrics(`${FONTS}/outfit-latin-${weight}-normal.woff`);
        const read = [...OUTFIT_CHARS].map((char) => metrics.advance(char.codePointAt(0)!));

        assert.equal(metrics.unitsPerEm, 1000);
        assert.deepEqual(read, OUTFIT_ADVANCES[weight]);
    }
});

test('table figures are tabular, and an unknown character counts as the widest', () => {
    assert.equal(textWidth('1111', 700, 10), textWidth('0000', 700, 10));
    assert.ok(textWidth('漢', 400, 10) >= textWidth('W', 400, 10));
});

test('transposed turns the raw cells, its names down the first column', () => {
    assert.deepEqual(
        transposed({
            columns: ['Period', 'Kenya', 'Ghana'],
            rows: [
                ['2020', '1.0', '2.0'],
                ['2021', '3.0'],
            ],
        }),
        {
            columns: ['', '2020', '2021'],
            rows: [
                ['Kenya', '1.0', '3.0'],
                ['Ghana', '2.0', '—'],
            ],
            namesColumn: 0,
        },
    );
});

test('a series table wider than the default width turns when it then fits', () => {
    const wide = periodsBySeries(3);
    const display = tableDisplay(wide);

    assert.equal(display.transposed, true);
    assert.deepEqual(display.view.columns, ['', '2020', '2021', '2022']);
    assert.ok(tableWidthCells(display) <= TABLE_WIDTH_DEFAULT);
    // The same cells as a payload table never turn.
    assert.ok(tableWidthCells(tableDisplay({ ...wide, series: undefined })) > TABLE_WIDTH_DEFAULT);
    assert.equal(tableDisplay({ ...wide, series: undefined }).transposed, false);
});

test('a series table stays as it is when it fits, runs long, or fits neither way', () => {
    // Fits: two countries.
    const narrow = periodsBySeries(3);
    const two = {
        ...narrow,
        columns: narrow.columns.slice(0, 3),
        rows: narrow.rows.map((row) => row.slice(0, 3)),
    };

    assert.equal(tableDisplay(two).transposed, false);
    // More rows than columns.
    assert.equal(tableDisplay(periodsBySeries(12)).transposed, false);

    // Too wide either way: long country names down the side.
    const long = periodsBySeries(5);
    const named = {
        ...long,
        columns: long.columns.map((name) =>
            name === 'Kenya' ? 'Democratic Republic of the Congo' : name,
        ),
    };

    assert.ok(tableWidthCells(tableDisplay(named)) > TABLE_WIDTH_DEFAULT);
    assert.equal(tableDisplay(named).transposed, false);
});

test('the unit heads the value column when it fits two header lines', () => {
    assert.deepEqual(tableDisplay(recipients(3, 'US$ per person')).view.columns, [
        'Recipient',
        'US$ per person',
    ]);

    const long = 'US Dollar, millions, constant 2023 prices';

    assert.equal(unitFitsHeader('US$ per person'), true);
    assert.equal(unitFitsHeader(long), false);

    const view = tableDisplay(recipients(3, long)).view;

    assert.deepEqual(view.columns, ['Recipient', 'Value']);
    assert.deepEqual(view.caption?.details, [long]);
});

test('a series table says its unit in the caption', () => {
    const view = tableDisplay({ ...periodsBySeries(12), info: info('US$ per person') }).view;

    assert.equal(view.columns.at(-1), 'Ghana');
    assert.deepEqual(view.caption?.details, ['US$ per person']);
});

test('a sketch table saved without the series flag keeps its series headers', () => {
    const unit = 'US$';
    const view = tableDisplay(
        widget({
            columns: ['Period', 'Kenya', 'Uganda'],
            rows: [
                ['2021', '4.90', '4.00'],
                ['2022', '5.10', '4.20'],
            ],
            info: info(unit),
            data: {
                columns: [
                    { key: 'series', label: 'Series' },
                    { key: 'period', label: 'Period' },
                    { key: 'value', label: 'Value' },
                    { key: 'unit', label: 'Unit' },
                ],
                rows: [
                    ['Kenya', '2021', 4.9, unit],
                    ['Kenya', '2022', 5.1, unit],
                    ['Uganda', '2021', 4, unit],
                    ['Uganda', '2022', 4.2, unit],
                ],
            },
        }),
    ).view;

    assert.deepEqual(view.columns, ['Period', 'Kenya', 'Uganda']);
    assert.deepEqual(view.caption?.details, [unit]);
});

test('a table whose rows mix units has no one unit', () => {
    const data = (units: string[]): CardData => ({
        columns: [
            { key: 'recipient', label: 'Recipient' },
            { key: 'value', label: 'Value' },
            { key: 'unit', label: 'Unit' },
        ],
        rows: units.map((unit, at) => [`Country ${at}`, at, unit]),
    });

    assert.equal(tableUnit({ info: info('US Dollar'), data: data(['USD', 'USD']) }), 'US Dollar');
    assert.equal(tableUnit({ info: info('US Dollar'), data: data(['USD', 'EUR']) }), null);
    assert.equal(tableUnit({ info: info(null), data: data(['USD']) }), null);
});

test('a table words its units, one to a row beside its value', () => {
    assert.equal(tableUnit({ info: info('Year'), data: undefined }), 'Years');

    const columns = [
        { key: 'recipient', label: 'Recipient' },
        { key: 'value', label: 'Value' },
    ];
    const { view } = tableDisplay({
        columns: ['Recipient', 'Unit', 'Value'],
        rows: [
            ['Kenya', 'Year', '60'],
            ['Ghana', 'Year', '1'],
            ['Chad', 'Percent', '5'],
        ],
        data: { columns: [...columns, { key: 'unit', label: 'Unit' }], rows: [] },
    });

    assert.deepEqual(
        view.rows.map((row) => row[1]?.text),
        ['Years', 'Year', 'Percent'],
    );
});

test('the estimated width grows with the text and holds the padding when empty', () => {
    const short = tableWidthCells(tableDisplay(recipients(3)));
    const longer = recipients(3);

    longer.rows[0]![0] = 'Saint Vincent and the Grenadines';

    assert.ok(tableWidthCells(tableDisplay(longer)) > short);
    assert.ok(tableWidthCells(tableDisplay(widget({ columns: [], rows: [] }))) >= 2);
});

test('a row label past the cap adds no width, as it wraps on the card', () => {
    const labelled = (label: string): number => {
        const table = recipients(3);

        table.rows[0]![0] = label;

        return tableWidthCells(tableDisplay(table));
    };
    const long = 'Bureau of Population, Refugees and Migration, United States';

    assert.ok(labelled(long) > labelled('Kenya'));
    assert.equal(labelled(`${long}, Department of State`), labelled(long));
});

test('a row is as tall as its wrapped labels, and a hidden repeat takes no line', () => {
    const long = 'Outstanding external debt denominated in Swiss Franc (% of guaranteed debt)';
    const at = { namesColumn: 1, frameWidth: 406 };
    const height = (first: string, second: string, repeated = false) =>
        rowPx([{ text: first }, { text: second }, { text: '1.0' }], { ...at, repeated });
    const short = height('Kenya', 'Debt');

    assert.ok(height(long, 'Debt') > short);
    assert.ok(height('Kenya', long) > short);
    assert.equal(height(long, 'Debt', true), short);

    // On a phone the root is 1.04 times the design's in a 325 px table: the
    // cap is 40% of the table, and lines and padding follow the root.
    const phone = (text: string) =>
        rowPx([{ text }, { text: '1.0' }], { frameWidth: 325, scale: 1.04 });

    assert.ok(Math.abs(phone('Kenya') - (27 * 1.04 + 1)) < 1e-9);
    assert.ok(Math.abs(phone(long) - ((14 + 3 * 13) * 1.04 + 1)) < 1e-9);

    // The spawn estimate prices the same rows: one long name over ten rows
    // shows once, so it adds less than ten long names do.
    const table = (name: (row: number) => string) => {
        const base = recipients(10);

        base.rows.forEach((row, index) => (row[0] = name(index)));

        return tableRows({ widget: base, widthCells: 22 });
    };

    assert.ok(table(() => long) < table((row) => `${long} ${row}`));
});

test('a names column in second place stops at the cap too', () => {
    const width = (name: string) =>
        tableWidthCells(
            tableDisplay(
                widget({
                    columns: ['Donor', 'Variable', 'Value'],
                    rows: [
                        ['Germany', name, '1.0'],
                        ['Japan', 'Debt', '2.0'],
                    ],
                    namesColumn: 1,
                }),
            ),
        );
    const long = 'Outstanding external debt denominated in Swiss Franc';

    assert.equal(width(`${long} (% of guaranteed debt)`), width(long));
});

test('the estimated height runs 28 px a row, and follows the rows shown', () => {
    const rows = (count: number, shown?: number) =>
        tableRows({ widget: recipients(count), widthCells: 22, shown });

    // Five rows are 140 px, seven cells.
    assert.equal(rows(8) - rows(3), 7);
    assert.equal(rows(40, 40) - rows(35, 35), 7);
    assert.equal(rows(40, 8) - rows(40, 3), 7);
    // Past the collapsed rows only the "Show all" control is added.
    assert.equal(rows(TABLE_ROWS_COLLAPSED + 1), rows(40));
    assert.ok(rows(TABLE_ROWS_COLLAPSED + 1) >= rows(TABLE_ROWS_COLLAPSED));
    assert.ok(rows(40, 40) > rows(40));
    // A short table shown in part carries the control it shows whole without.
    assert.ok(rows(8, 5) > rows(5));
    // The count is held between the floor and every row.
    assert.equal(rows(40, 1), rows(40, 3));
    assert.equal(rows(40, 99), rows(40, 40));
});

test('the rows shown and the control under them', () => {
    const cases: [
        total: number,
        shown: number | undefined,
        fewer: number | null,
        count: number,
        control: ReturnType<typeof showControl>,
    ][] = [
        // The default: TABLE_ROWS_COLLAPSED at most, "Show all" past it.
        [20, undefined, null, 10, { label: 'all', to: 20 }],
        [6, undefined, null, 6, null],
        // The floor, and a table at or under it with no control.
        [20, 1, null, 3, { label: 'all', to: 20 }],
        [3, 1, null, 3, null],
        [2, 1, null, 2, null],
        [20, 7.4, null, 7, { label: 'all', to: 20 }],
        // Every row shown goes back to the count "Show all" left, or the default.
        [20, 99, null, 20, { label: 'fewer', to: 10 }],
        [20, 20, 5, 20, { label: 'fewer', to: 5 }],
        [6, 4, null, 4, { label: 'all', to: 6 }],
        [6, 6, 4, 6, { label: 'fewer', to: 4 }],
        [0, undefined, null, 0, null],
    ];

    for (const [total, shown, fewer, count, control] of cases) {
        assert.equal(rowsShown(total, shown), count, `${total} rows at ${shown}`);
        assert.deepEqual(showControl(total, count, fewer), control, `${total} rows at ${shown}`);
    }
});

test('a height asked of a table takes the most whole rows that fit it', () => {
    // 1.4 cells a row over 10 cells of everything else.
    const band = {
        floor: 3,
        total: 12,
        heightAt: (rows: number) => 10 + Math.ceil(rows * 1.4),
        pad: 3,
    };
    const flex = (shown: number) => ({
        min: 15,
        max: 30,
        ideal: band.heightAt(shown),
        tidyMin: band.heightAt(shown),
    });

    // `ideal` and `tidyMin` are the height of the rows the card shows,
    // whatever the ask and the count it arrived with.
    const asked: [ask: number, rows: number, shown: number, spare: number][] = [
        [20, 20, 7, 0],
        // Short of the next row, the card takes the height with the spare at its foot.
        [21, 21, 7, 1],
        [22, 22, 8, 0],
        // Clamped to the band: the floor, and every row with its pad.
        [5, 15, 3, 0],
        [99, 30, 12, 3],
    ];

    for (const [ask, rows, shown, spare] of asked) {
        assert.deepEqual(
            shownFit(band, 5, { ask, spare: 2 }),
            { rows, shown, spare, flex: flex(shown) },
            `ask ${ask}`,
        );
    }

    const kept: [shown: number, held: number | undefined, spare: number, rows: number][] = [
        [7, undefined, 0, 20],
        // The card carries its spare under the rows it needs.
        [7, undefined, 1, 21],
        // A loaded height of the need plus 0 to the pad sets the spare.
        [7, 22, 0, 22],
        [7, 23, 0, 23],
        [7, 24, 0, 20],
        [7, 19, 2, 20],
        [12, 30, 0, 30],
        [12, 31, 0, 27],
    ];

    for (const [shown, held, spare, rows] of kept) {
        assert.deepEqual(
            shownFit(band, shown, { held, spare }),
            {
                rows,
                shown,
                spare: rows - band.heightAt(shown),
                flex: flex(shown),
            },
            `${shown} rows holding ${held} with spare ${spare}`,
        );
    }
});

test('a table follows its need plus the spare it carries', () => {
    const band = (extra: number) => ({
        floor: 3,
        total: 40,
        heightAt: (rows: number) => extra + Math.ceil(rows * 1.4),
        pad: 3,
    });
    const tall = band(12);
    const short = band(10);

    // A note two cells tall goes, and the card with no spare takes its new need.
    assert.equal(shownFit(short, 8, { spare: 0 }).rows, short.heightAt(8));
    // A loaded table of 40 rows at its collapsed count, two cells over its need,
    // where the next row starts one cell over.
    assert.equal(tall.heightAt(11) - tall.heightAt(10), 2);
    const loaded = shownFit(tall, 10, { held: tall.heightAt(10) + 2 });
    assert.deepEqual([loaded.rows, loaded.shown, loaded.spare], [tall.heightAt(10) + 2, 10, 2]);
    // The spare holds as the need changes beneath it.
    assert.equal(shownFit(short, 10, { spare: loaded.spare }).rows, short.heightAt(10) + 2);
});

test('a title that wraps in the card title type adds the row its second line takes', () => {
    // 61 characters fit one line at 12 px / 300 and wrap at 14 px / 500.
    const body = recipients(2);
    const rows = (title: string) => tableRows({ widget: { ...body, title }, widthCells: 22 });

    assert.equal(
        rows('Health aid per person in the lowest income countries over the') - rows('Health aid'),
        1,
    );
});

test('a table makes room for every line of its source, under a left-out line too', () => {
    const rows = (sourceName: string, leftOut?: string[]) =>
        tableRows({
            widget: { ...recipients(2), info: { ...info(null), sourceName, leftOut } },
            widthCells: 22,
        });
    // Four lines beside the mark, three more than the short name's, at 14.85 px each.
    const long = 'Multilateral development banks '.repeat(7);

    for (const leftOut of [undefined, ['No figures for Italy.']]) {
        const more = rows(long, leftOut) - rows('OECD DAC1', leftOut);

        assert.ok(more === 2 || more === 3, `${more} cells`);
    }
});

test('a table wider than its card makes room for the scrollbar', () => {
    // Five row counts step the height through every px offset in a cell, so
    // the 8 px bar tips at least one of them into another cell.
    const tables = [1, 2, 3, 4, 5].map((count) => ({
        ...periodsBySeries(count),
        series: undefined,
        title: 'Aid',
    }));
    const extra = tables.map((wide) => {
        const natural = tableWidthCells(tableDisplay(wide));

        return (
            tableRows({ widget: wide, widthCells: natural - 4 }) -
            tableRows({ widget: wide, widthCells: natural })
        );
    });

    assert.ok(extra.includes(1));
    assert.ok(extra.every((cells) => cells === 0 || cells === 1));
});
