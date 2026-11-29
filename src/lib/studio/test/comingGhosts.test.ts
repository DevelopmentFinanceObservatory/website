import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
    comingNotice,
    ghostLabel,
    titledGhosts,
} from '../../../components/organisms/Studio/canvas/comingGhosts.ts';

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
