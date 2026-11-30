import assert from 'node:assert/strict';
import test from 'node:test';

import type { CardSource } from '../../chat/widgets.ts';
import computed from '../../studio/test/fixtures/descriptions/description-computed-quotient-credited.json' with { type: 'json' };
import {
    cardFactsOf,
    formatTableValue,
    hasRows,
    type Row,
    rowsOf,
    tableColumnsOf,
} from '../cardFacts.ts';

test('a key number saved with its change as text gives its stored row, and a file holding more', () => {
    // As a share's payload stores a card saved before `stat`: its one
    // headline row, and its change only as the face prints it.
    const facts = cardFactsOf({
        kind: 'key_number',
        id: 'kn',
        label: 'Kenya',
        value: '91.1',
        change: '+15.9% from 2019 to 2023',
        data: {
            columns: [
                { key: 'series', label: 'Series' },
                { key: 'period', label: 'Period' },
                { key: 'value', label: 'Value' },
                { key: 'unit', label: 'Unit' },
            ],
            rows: [['Kenya', '2023', 91.127, 'USD']],
        },
    });

    assert.deepEqual(
        [facts?.rows, facts?.rowsCoverFile],
        [[{ series: 'Kenya', period: '2023', value: 91.127, unit: 'USD' }], false],
    );
});

// A key number holding `description` and the stored `sources` beside it.
const described = (description: unknown, sources: CardSource[]) =>
    cardFactsOf({
        kind: 'key_number',
        id: 'kn',
        label: 'Kenya',
        value: '0.3',
        data: {
            columns: [
                { key: 'series', label: 'Series' },
                { key: 'period', label: 'Period' },
                { key: 'value', label: 'Value' },
            ],
            rows: [['Kenya', '2023', 0.3]],
        },
        info: {
            label: 'OECD CRS',
            sourceId: null,
            sourceName: null,
            sourceCount: sources.length,
            indicatorCount: 1,
            years: null,
            unit: null,
            licence: null,
            dataThrough: null,
            lastRefreshed: null,
            sources,
            description,
        },
    })?.sources;

const stored = (
    id: string | null,
    name: string,
    url: string | null,
    licence: string | null,
): CardSource => ({ id, name, url, licence, retrieved: null });

const [oecd, wdi, oda, gni] = computed.input.sources;
const STORED = [
    stored(oecd.ref, oecd.label, 'https://oecd.example/crs', 'OECD stored terms'),
    stored(null, wdi.label, 'https://worldbank.example/wdi', 'CC BY 4.0'),
    stored(oda.ref, oda.label, null, null),
    stored(gni.ref, gni.label, null, null),
];

for (const [name, description, expected] of [
    [
        "a documented source links to its page and an undocumented one to its stored entry's page",
        {
            ...computed.input,
            sources: [
                { ...oecd, licence: undefined },
                { ...wdi, documentation: undefined },
                oda,
                gni,
            ],
        },
        [
            {
                key: 'provenance/OECDCreditorReportingSystem',
                name: 'OECD Creditor Reporting System (CRS)',
                url: '/data/sources/provenance/OECDCreditorReportingSystem',
                licence: 'OECD stored terms',
            },
            {
                key: 'World Bank World Development Indicators',
                name: 'World Bank World Development Indicators',
                url: 'https://worldbank.example/wdi',
                licence: 'CC BY 4.0',
            },
        ],
    ],
    [
        'two specs documented under one source page under one name credit it once, and an escaped page links escaped',
        {
            ...computed.input,
            sources: [
                { ...oecd, documentation: '/api/graph/documentation/dc/d/CRS%23v2' },
                { ...oecd, ref: 'spec_2', documentation: '/api/graph/documentation/dc/d/CRS%23v2' },
                oda,
                gni,
            ],
        },
        [
            {
                key: 'dc/d/CRS#v2',
                name: 'OECD Creditor Reporting System (CRS)',
                url: '/data/sources/dc/d/CRS%23v2',
                licence: 'OECD Terms and Conditions',
            },
        ],
    ],
    [
        'two specs documented under one source page under two names credit both, as the card face does',
        {
            ...computed.input,
            sources: [
                { ...oecd, documentation: '/api/graph/documentation/dc/d/CRS%23v2' },
                {
                    ...wdi,
                    label: 'CRS flows',
                    documentation: '/api/graph/documentation/dc/d/CRS%23v2',
                },
                oda,
                gni,
            ],
        },
        [
            {
                key: 'dc/d/CRS#v2',
                name: 'OECD Creditor Reporting System (CRS)',
                url: '/data/sources/dc/d/CRS%23v2',
                licence: 'OECD Terms and Conditions',
            },
            {
                key: 'dc/d/CRS#v2',
                name: 'World Bank CRS flows',
                url: '/data/sources/dc/d/CRS%23v2',
                licence: 'CC BY 4.0',
            },
        ],
    ],
    [
        'a computed card whose description is refused credits its stored sources but not its inputs',
        { ...computed.input, about: null },
        [
            {
                key: oecd.ref,
                name: oecd.label,
                url: 'https://oecd.example/crs',
                licence: 'OECD stored terms',
            },
            {
                key: wdi.label,
                name: wdi.label,
                url: 'https://worldbank.example/wdi',
                licence: 'CC BY 4.0',
            },
        ],
    ],
    [
        'a card whose description is refused and names no stored source credits the names it gives',
        { ...computed.input, about: null, sources: [{ ...oecd, label: 'OECD CRS' }, oda, gni] },
        [{ key: 'OECD CRS', name: 'OECD CRS', url: null, licence: null }],
    ],
] as const) {
    test(`a card's sources: ${name}`, () => {
        assert.deepEqual(described(description, STORED), expected);
    });
}

const row = (series: string, period: string, unit: string | null): Row => ({
    series,
    period,
    value: 1,
    unit,
});

for (const [name, rows, expected] of [
    [
        'one series and one unit move into the caption',
        [row('Kenya', '1960', 'Year'), row('Kenya', '1961', 'Year')],
        { shown: ['period'], shared: { series: 'Kenya', unit: 'Year' } },
    ],
    [
        'two series keep the series column, and one period moves',
        [row('Kenya', '2023', 'USD'), row('Ghana', '2023', 'USD')],
        { shown: ['series'], shared: { period: '2023', unit: 'USD' } },
    ],
    [
        'a single row keeps its period as the row header',
        [row('Kenya', '2023', null)],
        { shown: ['period'], shared: { series: 'Kenya' } },
    ],
    [
        'an empty unit on every row drops with nothing to state',
        [row('Kenya', '2023', ''), row('Kenya', '2024', '')],
        { shown: ['period'], shared: { series: 'Kenya' } },
    ],
    [
        'units that differ keep the unit column',
        [row('Kenya', '2022', 'USD'), row('Ghana', '2023', null)],
        { shown: ['series', 'period', 'unit'], shared: {} },
    ],
] as const) {
    test(`a table's columns: ${name}`, () => {
        assert.deepEqual(tableColumnsOf(rows), expected);
    });
}

const TABLE_COLUMNS = [
    { key: 'country', label: 'Country' },
    { key: 'sector', label: 'Sector' },
    { key: 'period', label: 'Period' },
    { key: 'value', label: 'Value' },
];

for (const [name, columns, rows, expected, made] of [
    [
        'a valued row named in every label column answers alone',
        TABLE_COLUMNS,
        [
            ['Kenya', 'Health', '2023', 1],
            ['Ghana', 'Health', '2023', 2],
        ],
        true,
        1,
    ],
    [
        'a row named only in a column that does not vary makes a row',
        TABLE_COLUMNS,
        [
            [null, 'Health', '2023', 1],
            [null, 'Health', '2024', 2],
        ],
        true,
        4,
    ],
    [
        'a row named only in a column that varies elsewhere makes none',
        TABLE_COLUMNS,
        [
            [null, 'Health', '2023', 1],
            ['Ghana', 'Health', '2023', null],
        ],
        false,
        4,
    ],
    [
        'a row with empty text in its one label column makes none',
        TABLE_COLUMNS.slice(1),
        [['', '2023', 1]],
        false,
        2,
    ],
    ['values with no label column make no row', TABLE_COLUMNS.slice(2), [['2023', 1]], false, 0],
] as const) {
    test(`whether values make a row: ${name}`, () => {
        let rowsMade = 0;
        const values = {
            columns: [...columns],
            rows: {
                *[Symbol.iterator]() {
                    for (const one of rows) {
                        rowsMade += 1;
                        yield [...one];
                    }
                },
            },
        };

        assert.equal(
            rowsOf({ columns: [...columns], rows: rows.map((one) => [...one]) }).length > 0,
            expected,
        );
        assert.deepEqual([hasRows(values), rowsMade], [expected, made]);
    });
}

test('a table cell keeps every stored digit, and an exponent where digits would read as 0', () => {
    const cases: [number, string][] = [
        [1357452310, '1,357,452,310'],
        [48.477, '48.477'],
        [0, '0'],
        [-2.5, '-2.5'],
        [1e-21, '1e-21'],
        [-3e-25, '-3e-25'],
        [0.000001, '0.000001'],
    ];

    for (const [value, shown] of cases) {
        assert.equal(formatTableValue(value), shown, String(value));
    }
});
