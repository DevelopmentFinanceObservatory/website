import assert from 'node:assert/strict';
import test from 'node:test';

import {
    cardDescription,
    citeLinkOnce,
    heldLabels,
    legacyPanel,
    panelViewOf,
    type CiteLink,
} from '../infoPanel.ts';
import type { CardInfo } from '../../chat/widgets.ts';
import type { HeldPeriod } from '../wire.ts';

import revision from './fixtures/descriptions/description-card-revision.json' with { type: 'json' };

test('a cite link whose snapshot throws settles as failed and can be made again', async (t) => {
    const warn = t.mock.method(console, 'warn', () => {});
    const inFlight = new Map<string, Promise<CiteLink>>();
    let calls = 0;
    const make = async (): Promise<CiteLink> => {
        calls += 1;
        throw new Error('snapshot not saved');
    };

    assert.deepEqual(await citeLinkOnce(inFlight, 'w1', make), { refusal: 'failed' });
    assert.equal(warn.mock.calls[0]?.arguments[0], 'Studio: a cite link could not be made');
    assert.equal(inFlight.size, 0);

    assert.deepEqual(await citeLinkOnce(inFlight, 'w1', make), { refusal: 'failed' });
    assert.equal(calls, 2);
});

test('cardDescription reads one stored description object once', () => {
    const info = { description: structuredClone(revision.input) };
    const first = cardDescription(info);

    assert.ok(first);
    assert.equal(cardDescription({ description: info.description }), first);
    assert.notEqual(cardDescription({ description: structuredClone(revision.input) }), first);
});

const held = (patch: Partial<HeldPeriod>): HeldPeriod => ({
    status: 'partial',
    start: '2025',
    end: '2025',
    served: true,
    source_name: null,
    share: null,
    basis: null,
    against: null,
    ...patch,
});

test('heldLabels words a served partial value share, series share and projection', () => {
    assert.deepEqual(
        heldLabels(
            [
                held({ share: 0.001, basis: 'value', against: '2024' }),
                held({ share: 0.123, basis: 'series', against: '2024' }),
                held({ status: 'projected', start: '2026', end: '2030' }),
            ],
            '2025',
        ),
        [
            '2025 partial: 0.1% of 2024 value reported',
            '2025 partial: 12% of 2024 series reported',
            'Reported to 2025 · projected 2026 to 2030',
        ],
    );
});

test('heldLabels shows nothing for a held-back period or an absent list', () => {
    assert.deepEqual(
        heldLabels([held({ served: false, share: 0.5, against: '2024' })], '2024'),
        [],
    );
    assert.deepEqual(heldLabels(undefined, '2024'), []);
});

const cardInfo = (patch: Partial<CardInfo>): CardInfo => ({
    label: 'OECD CRS',
    sourceId: null,
    sourceName: null,
    sourceCount: 1,
    indicatorCount: 1,
    years: { start: '2021', end: '2025' },
    unit: null,
    licence: null,
    dataThrough: null,
    lastRefreshed: null,
    ...patch,
});

test('the legacy period row says a latest window rolls and keeps the span otherwise', () => {
    const rowOf = (patch: Partial<CardInfo>) => legacyPanel(cardInfo(patch)).blocks[0]?.rows[0];

    assert.deepEqual(rowOf({ periodMode: 'rolling', latestPeriods: 5, periodGrain: 'year' }), {
        label: 'Years',
        value: 'Latest 5 years (2021–2025)',
    });
    assert.deepEqual(
        rowOf({
            years: { start: '2025-01', end: '2025-06' },
            periodMode: 'rolling',
            latestPeriods: 6,
            periodGrain: 'month',
        }),
        { label: 'Period', value: 'Latest 6 months (2025-01–2025-06)' },
    );
    assert.deepEqual(rowOf({ periodMode: 'rolling' }), { label: 'Years', value: '2021–2025' });
    assert.deepEqual(rowOf({ periodMode: 'fixed' }), { label: 'Years', value: '2021–2025' });
});

test('the described panel words the same latest window as the legacy one', () => {
    const description = structuredClone(revision.input);

    const rowsOf = (patch: Partial<CardInfo>) => {
        const view = panelViewOf(cardInfo({ description, ...patch }), {
            retrievedOn: '2026-10-12',
        });

        assert.equal(view.kind, 'described');

        return view.kind === 'described' ? view.rows.filter((row) => row.label === 'Years') : [];
    };

    assert.deepEqual(rowsOf({ latestPeriods: 15, periodGrain: 'year' }), [
        { label: 'Years', value: 'Latest 15 years (2010–2024)' },
    ]);
    assert.deepEqual(rowsOf({}), [{ label: 'Years', value: '2010–2024' }]);
});
