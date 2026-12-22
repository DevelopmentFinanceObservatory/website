import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
    comingNotice,
    ghostLabel,
    ghostSizing,
    ghostSpan,
    titledGhosts,
} from '../../../components/organisms/Studio/canvas/comingGhosts.ts';
import {
    resolveCardView,
    SPAN_DEFAULT,
    spawnSpan,
} from '../../../components/organisms/Studio/canvas/layout.ts';
import type { Widget } from '../../chat/widgets.ts';

// Takes several lines at any start width.
const long =
    'Total official development assistance disbursements to sub-Saharan Africa from Development Assistance Committee countries, constant 2023 US dollars, excluding in-donor refugee costs';

describe('footprints', () => {
    // A key number's placeholder holds the size its card starts at: 14 cells
    // wide, or 18 when the title would wrap the card more than a row taller.
    const titles: [title: string, w: number, h: number][] = [
        ['GDP', 14, 8],
        ['Domestic general government health expenditure share of general', 14, 10],
        [long, 18, 11],
    ];

    it('holds the rows a fresh key number spawns at while its title is not known', () => {
        assert.equal(ghostSpan({ type: 'stat_card', title: '' }).h, SPAN_DEFAULT.key_number.h);
    });

    for (const [title, w, h] of titles) {
        it(`holds ${w} by ${h} cells for a key number titled "${title.slice(0, 24)}…", as its card does`, () => {
            const card: Widget = { kind: 'key_number', id: 'k', label: title, value: '5' };

            assert.deepEqual(ghostSpan({ type: 'stat_card', title }), { w, h });
            assert.deepEqual(spawnSpan(card, resolveCardView(card, undefined)), { w, h });
        });
    }
});

it("a chart's placeholder leaves room for the lines of its title", () => {
    const least = (title: string) => ghostSizing({ type: 'line_chart', title }).bandAt(22).min;

    assert.ok(least(long) > least('ODA'));
});

describe('labels and notices', () => {
    it('names the kind in the panel words, and a planned card with no kind', () => {
        assert.equal(ghostLabel('line_chart'), 'Line chart');
        assert.equal(ghostLabel('stat_card'), 'Key number');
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
