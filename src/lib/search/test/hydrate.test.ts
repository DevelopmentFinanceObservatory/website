/* eslint-disable @typescript-eslint/no-explicit-any -- these tests read the flat spec shape normalizeResponse returns, as view.ts does */
import assert from 'node:assert/strict';
import test from 'node:test';

import { hydrateDefiniteSpec, withStreamedHeadline } from '../hydrate.ts';
import { coverageSentence } from '../view.ts';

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

const hydrate = (headlines: Record<string, any>): any =>
    hydrateDefiniteSpec(spec(), {}, {}, headlines);

test('a headline on the observations event replaces the answer headline', () => {
    const streamed = withStreamedHeadline(
        {},
        {
            kind: 'observations',
            spec_id: 'spec_a',
            observations: noObservations,
            headline: headlineOf(2023, 90, 40),
        },
    );
    const hydrated = hydrate(streamed);

    assert.equal(hydrated.headline.year, 2023);
    assert.equal(
        coverageSentence(hydrated),
        '2023 is the latest year with data: 90 values for 40 of the 145 recipients that have data.',
    );
    assert.doesNotMatch(coverageSentence(hydrated) ?? '', /2024/);
});

test('an observations event without a headline leaves the answer headline unchanged', () => {
    const streamed = withStreamedHeadline(
        {},
        { kind: 'observations', spec_id: 'spec_a', observations: noObservations },
    );

    assert.deepEqual(streamed, {});
    assert.deepEqual(hydrate(streamed).headline, spec().headline);
    assert.deepEqual(
        withStreamedHeadline(
            { spec_a: headlineOf(2023, 90, 40) },
            {
                kind: 'observations',
                spec_id: 'spec_a',
                observations: noObservations,
                headline: null,
            },
        ),
        { spec_a: headlineOf(2023, 90, 40) },
    );
});

test('live hydration takes the streamed headline over the response headline', () => {
    const hydrated = hydrate({ spec_a: headlineOf(2023, 90, 40) });

    assert.equal(hydrated.headline.year, 2023);
    assert.equal(hydrated.observations, null);
});

test('a snapshot with captured rows states no latest-year headline, whatever streamed', () => {
    for (const headlines of [{} as Record<string, any>, { spec_a: headlineOf(2023, 90, 40) }]) {
        const hydrated: any = hydrateDefiniteSpec(spec(), {}, {}, headlines, noObservations);

        assert.equal(hydrated.observations, noObservations);
        assert.equal(hydrated.headline, null);
        assert.equal(coverageSentence(hydrated), null);
    }
});

test('a snapshot part states no headline while its pinned rows are pending', () => {
    const hydrated: any = hydrateDefiniteSpec(
        spec(),
        {},
        {},
        { spec_a: headlineOf(2023, 90, 40) },
        undefined,
        true,
    );

    assert.equal(hydrated.observations, null);
    assert.equal(hydrated.headline, null);
});
