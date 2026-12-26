import assert from 'node:assert/strict';
import test from 'node:test';

import {
    cardDescription,
    cardPeriodRow,
    cardWarnings,
    citeLinkOnce,
    heldLabels,
    legacyPanel,
    panelViewOf,
    type CiteLink,
} from '../infoPanel.ts';
import type { CardInfo } from '../../chat/widgets.ts';
import { faceCaveatsOf } from '../liveCards.ts';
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

test('a described card lists the warnings of its version, less those its caveats state', () => {
    const caveat = { kind: 'places_or_donors_overlap', text: 'Africa includes Kenya.' };
    const warnings = [
        { code: 'some_new_code', severity: 'info', detail: 'Read this with care.' },
        { code: 'places_or_donors_overlap', severity: 'warn', detail: 'The same again.' },
    ];
    const listed = (caveats: object[]) => {
        const description = { ...structuredClone(revision.input), caveats };
        const info = { description, warnings } as unknown as CardInfo;
        const view = panelViewOf(info, { retrievedOn: '' });

        assert.ok(view.kind === 'described');

        const face = faceCaveatsOf(info);

        // In the face's order, so an overlap is not the note a long list folds.
        assert.deepEqual(
            view.keepInMind.filter((text) => face.includes(text)),
            face,
        );

        return face;
    };
    const both = listed([caveat]);

    assert.deepEqual(both, [caveat.text, 'Read this with care.']);
    assert.equal(listed([]).length, 2);
    assert.notEqual(listed([])[0], caveat.text);

    // A caveat worded as one of two warnings that share its code repeats that one alone.
    const others = [
        { code: 'members_left_out', severity: 'warn', detail: 'Kenya is left out of the share.' },
        { code: 'members_left_out', severity: 'warn', detail: 'Chad is left out of the growth.' },
    ];
    const about = (text: string) => ({
        description: {
            ...structuredClone(revision.input),
            caveats: [{ kind: 'members_left_out', text }],
        },
        warnings: others,
    });

    assert.deepEqual(cardWarnings(about(others[0]!.detail)), [others[1]]);
    assert.deepEqual(cardWarnings(about('Some members are left out.')), []);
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

const periodRowsOf = (view: ReturnType<typeof panelViewOf>) =>
    (view.kind === 'described' ? view.rows : view.blocks.flatMap((block) => block.rows)).filter(
        (row) => row.label === 'Years' || row.label === 'Period',
    );

test('the legacy panel words a stored unit', () => {
    const view = panelViewOf(cardInfo({ unit: 'Year' }), { retrievedOn: '2026-10-12' });

    assert.ok(view.kind !== 'described');
    assert.equal(
        view.blocks.flatMap(({ rows }) => rows).find(({ label }) => label === 'Unit')?.value,
        'Years',
    );
});

test('the legacy period row reads the period fields alone', () => {
    const rowsOf = (patch: Partial<CardInfo>) => periodRowsOf(legacyPanel(cardInfo(patch)));

    // A table has no axis window, so its years come from the period fields.
    assert.deepEqual(
        rowsOf({
            years: null,
            periodStart: '2020',
            periodEnd: '2024',
            latestPeriods: 5,
            periodGrain: 'year',
        }),
        [{ label: 'Years', value: 'Latest 5 years (2020–2024)' }],
    );
    // A bar chart or stat card at the latest period alone.
    assert.deepEqual(
        rowsOf({
            years: { start: '2024', end: '2024' },
            periodStart: '2024',
            periodEnd: '2024',
            latestPeriods: 1,
            periodGrain: 'year',
        }),
        [{ label: 'Years', value: 'Latest 1 year (2024)' }],
    );
    // A monthly fixed window is labelled by its grain.
    assert.deepEqual(
        rowsOf({
            years: null,
            periodStart: '2023-01',
            periodEnd: '2023-06',
            periodMode: 'fixed',
            periodGrain: 'month',
        }),
        [{ label: 'Period', value: '2023-01–2023-06' }],
    );
    // A card saved before the platform stated period fields shows the span it was saved with.
    assert.deepEqual(rowsOf({ periodMode: 'rolling' }), [{ label: 'Years', value: '2021–2025' }]);
    assert.deepEqual(rowsOf({ years: null }), []);
});

test('both panels show the window a line chart draws when its first year holds no value', () => {
    // The description's drawn span starts at the first value, 2010; the window starts a
    // year before it.
    const info = cardInfo({
        years: { start: '2010', end: '2024' },
        periodStart: '2009',
        periodEnd: '2024',
        latestPeriods: 16,
        periodGrain: 'year',
    });
    const described = periodRowsOf(
        panelViewOf(
            { ...info, description: structuredClone(revision.input) },
            {
                retrievedOn: '2026-10-12',
            },
        ),
    );
    const legacy = periodRowsOf(legacyPanel(info));

    assert.deepEqual(described, [{ label: 'Years', value: 'Latest 16 years (2009–2024)' }]);
    assert.deepEqual(legacy, described);
});

test('a reloaded described card without period fields shows one span in Download Data and the panel', () => {
    // Saved before the platform stated period fields: its fact summary window (2012–2024)
    // and its description's drawn span (2010–2024) differ.
    const info = cardInfo({
        years: { start: '2012', end: '2024' },
        description: structuredClone(revision.input),
    });

    assert.deepEqual(cardPeriodRow(info), { label: 'Years', value: '2010–2024' });
    assert.deepEqual(periodRowsOf(panelViewOf(info, { retrievedOn: '2026-10-12' })), [
        cardPeriodRow(info),
    ]);
    // A card whose description the reader refuses shows its saved window, as the legacy
    // panel does.
    const refused = cardInfo({ description: { ...structuredClone(revision.input), caveats: 'x' } });

    assert.deepEqual(cardPeriodRow(refused), { label: 'Years', value: '2021–2025' });
    assert.deepEqual(periodRowsOf(panelViewOf(refused, { retrievedOn: '2026-10-12' })), [
        cardPeriodRow(refused),
    ]);
});

test('an accepted description with no span falls back to the window the card was saved with', () => {
    const description = structuredClone(revision.input);

    delete (description.about.drawn as { period?: unknown }).period;
    const info = cardInfo({ description });

    assert.ok(cardDescription(info));
    assert.deepEqual(cardPeriodRow(info), { label: 'Years', value: '2021–2025' });
    assert.deepEqual(periodRowsOf(panelViewOf(info, { retrievedOn: '2026-10-12' })), [
        cardPeriodRow(info),
    ]);
});
