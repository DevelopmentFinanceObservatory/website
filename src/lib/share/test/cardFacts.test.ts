import assert from 'node:assert/strict';
import test from 'node:test';

import type { KeyNumberWidget } from '../../chat/widgets.ts';
import { cardFactsOf } from '../cardFacts.ts';

// A key number as a share's payload stores it: its one headline row, and
// its change as the face prints it on a card saved before `stat`, or as
// `stat` keeps it after.
const keyNumber = (change: Partial<Pick<KeyNumberWidget, 'change' | 'stat'>>): KeyNumberWidget => ({
    kind: 'key_number',
    id: 'kn',
    label: 'Kenya',
    value: '91.1',
    data: {
        columns: [
            { key: 'series', label: 'Series' },
            { key: 'period', label: 'Period' },
            { key: 'value', label: 'Value' },
            { key: 'unit', label: 'Unit' },
        ],
        rows: [['Kenya', '2023', 91.127, 'USD']],
    },
    ...change,
});

for (const [label, widget, rowsCoverFile] of [
    ['a key number without a change', keyNumber({}), true],
    [
        'a key number whose stat holds a change',
        keyNumber({
            stat: {
                value: 91.127,
                period: '2023',
                change: { derivation: 'difference', basis: ['2019', '2023'], value: 12.5 },
            },
        }),
        false,
    ],
    [
        'a key number saved with its change as text',
        keyNumber({ change: '+15.9% from 2019 to 2023' }),
        false,
    ],
] as const) {
    test(`${label} gives its stored row, and says whether its file holds only that row's period`, () => {
        const facts = cardFactsOf(widget);

        assert.deepEqual(
            [facts?.rows, facts?.rowsCoverFile],
            [[{ series: 'Kenya', period: '2023', value: 91.127, unit: 'USD' }], rowsCoverFile],
        );
    });
}
