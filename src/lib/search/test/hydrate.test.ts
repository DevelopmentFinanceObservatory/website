/* eslint-disable @typescript-eslint/no-explicit-any -- these tests read the flat spec shape normalizeResponse returns, as view.ts does */
import assert from 'node:assert/strict';
import test from 'node:test';

import { hydrateDefiniteSpec, withStreamedObservations } from '../hydrate.ts';
import { coverageSentence } from '../view.ts';
import { isWithdrawn, withoutWithdrawal } from '../withdrawn.ts';

const noObservations = { series: [], total_obs: 0, truncated: false };

const headlineOf = (year: number, observations: number, recipients: number) => ({
    year,
    year_named: false,
    observations,
    series: observations,
    role_counts: { financingRecipient: recipients },
    recent_years: [
        {
            year,
            observations,
            series: observations,
            role_counts: { financingRecipient: recipients },
        },
    ],
});

const spec = (): any => ({
    spec_id: 'spec_a',
    entities: [{ ref: 'country/DEU', label: 'Germany', role: 'origin' }],
    coverage: {
        kind: 'breadth',
        dimensions: [{ label: 'recipients', count: 145 }],
    },
    headline: headlineOf(2024, 155, 61),
    facet_options: [],
});

type Streamed = ReturnType<typeof withStreamedObservations>;

const event = (headline?: ReturnType<typeof headlineOf> | null): any => ({
    kind: 'observations',
    spec_id: 'spec_a',
    observations: noObservations,
    ...(headline !== undefined && { headline }),
});

const hydrate = (streamed: Streamed, snapshot = false, frozen?: typeof noObservations): any =>
    hydrateDefiniteSpec(spec(), streamed, {}, frozen, snapshot);

test('a headline on the observations event replaces the answer headline', () => {
    const hydrated = hydrate(withStreamedObservations({}, event(headlineOf(2023, 90, 40))));

    assert.equal(hydrated.headline.year, 2023);
    assert.equal(hydrated.observations, noObservations);
    assert.equal(
        coverageSentence(hydrated),
        '2023 is the latest year with data: 90 values for 40 of the 145 recipients that have data.',
    );
    assert.doesNotMatch(coverageSentence(hydrated) ?? '', /2024/);
});

test('an observations event without a headline leaves the answer headline unchanged', () => {
    for (const none of [undefined, null]) {
        const hydrated = hydrate(withStreamedObservations({}, event(none)));

        assert.deepEqual(hydrated.headline, spec().headline);
    }
});

test('a later observations event with no headline clears the earlier override', () => {
    // A resubmit's sibling falls back to 2023, then recovers 2024 on the next stream.
    const fallback = withStreamedObservations({}, event(headlineOf(2023, 90, 40)));

    assert.equal(hydrate(fallback).headline.year, 2023);

    const recovered = withStreamedObservations(fallback, event());

    assert.equal(hydrate(recovered).headline.year, 2024);
});

test('a snapshot with captured rows states no latest-year headline, whatever streamed', () => {
    for (const streamed of [{}, withStreamedObservations({}, event(headlineOf(2023, 90, 40)))]) {
        const hydrated = hydrate(streamed, false, noObservations);

        assert.equal(hydrated.observations, noObservations);
        assert.equal(hydrated.headline, null);
        assert.equal(coverageSentence(hydrated), null);
    }
});

test('a snapshot part states no headline while its pinned rows are pending', () => {
    const hydrated = hydrate(withStreamedObservations({}, event(headlineOf(2023, 90, 40))), true);

    assert.equal(hydrated.observations, noObservations);
    assert.equal(hydrated.headline, null);
});

test('a withdrawn answer keeps no headline, and a snapshot keeps its captured rows', () => {
    const withdrawn = {
        ...noObservations,
        omitted: { reason: 'observations_withdrawn', message: 'withdrawn' },
    };
    const streamed = withStreamedObservations({}, {
        ...event(headlineOf(2024, 155, 61)),
        observations: withdrawn,
    } as any);
    const captured = { series: [{ points: [] }], total_obs: 155, truncated: false } as any;

    for (const [hydrated, observations] of [
        [hydrate(streamed), withdrawn],
        // Its own version is served: the rows are pending, then shown.
        [hydrate(streamed, true), null],
        [hydrate(streamed, true, captured), captured],
    ]) {
        assert.equal(hydrated.observations, observations);
        assert.equal(hydrated.headline, null);
    }
});

test('withoutWithdrawal drops the withdrawal and keeps the other warnings', () => {
    const other = { code: 'observations_windowed' };
    const part = withoutWithdrawal({ warnings: [{ code: 'observations_withdrawn' }, other] });

    assert.deepEqual(part.warnings, [other]);
    assert.equal(isWithdrawn(part), false);
});
