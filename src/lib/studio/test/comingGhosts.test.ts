import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
    comingNotice,
    ghostLabel,
    ghostSpan,
    titledGhosts,
} from '../../../components/organisms/Studio/canvas/comingGhosts.ts';

describe('footprints', () => {
    // A key number's placeholder holds the rows its title wraps to, as the
    // landed card measures them at 20 cells wide with a one-line caption and
    // source: one title line takes eight rows and three take ten.
    const titles: [string, number][] = [
        ['GDP', 8],
        ['Domestic general government health expenditure share of general', 9],
        [
            'Domestic general government health expenditure share of general government expenditure in Kenya, 2023',
            10,
        ],
    ];

    for (const [title, rows] of titles) {
        it(`holds ${rows} rows for a key number titled "${title.slice(0, 24)}…"`, () => {
            assert.deepEqual(ghostSpan({ type: 'stat_card', title }), { w: 20, h: rows });
        });
    }
});

describe('labels and notices', () => {
    it('names the kind in the panel words, and a planned card with no kind', () => {
        assert.equal(ghostLabel('line_chart'), 'Line chart · drawing');
        assert.equal(ghostLabel('stat_card'), 'Key number · drawing');
        assert.equal(ghostLabel(null), 'Planned');
    });

    it('shows titles only where two placeholders share a label', () => {
        const same = titledGhosts([
            { id: 'a', type: 'line_chart' },
            { id: 'b', type: 'line_chart' },
            { id: 'c', type: 'table' },
        ]);

        assert.deepEqual([...same].sort(), ['a', 'b']);
    });

    it('announces a batch once, by its kinds', () => {
        assert.equal(
            comingNotice([{ type: 'line_chart' }, { type: 'bar_chart' }]),
            '2 charts on the way',
        );
        assert.equal(comingNotice([{ type: 'stat_card' }]), '1 key number on the way');
        assert.equal(
            comingNotice([{ type: 'table' }, { type: 'stat_card' }]),
            '2 cards on the way',
        );
        assert.equal(comingNotice([{ type: null }, { type: null }]), '2 cards planned');
    });
});
