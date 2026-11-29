import assert from 'node:assert/strict';
import test from 'node:test';

import { cardFactsOf } from '../cardFacts.ts';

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
