import assert from 'node:assert/strict';
import test from 'node:test';

import { cardFactsOf, formatTableValue, type Row, tableColumnsOf } from '../cardFacts.ts';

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
