import assert from 'node:assert/strict';
import test from 'node:test';

import refs from '../_data/refs.json' with { type: 'json' };

import { AidRowsError, YEARS } from './aid.ts';
import { hivFromRows, type HivKey, hivSources, type RefusableReads } from './figures.ts';
import { AID_DATA, AID_READ_ROWS, aidReads, byFinance } from './rowsFixture.mts';
import { UnaidsRowsError } from './unaids.ts';

const LAST = String(YEARS.at(-1));
const FIRST = String(YEARS[0]);

/** One row of a UNAIDS read, in the columns DFO's versions carry. */
const unaidsRow = (
    series: string,
    place: string,
    year: string,
    value: number | null,
): Record<string, unknown> => ({
    stat_var: `undata/unaids/${series}`,
    observationAbout: place,
    observationAbout_label: place,
    time_period: year,
    value,
    unit: null,
    status: null,
});

const rows = (): Record<HivKey, Record<string, unknown>[]> => ({
    ...aidReads(),
    plhiv: [
        unaidsRow('PLWH', 'country/KEN', LAST, 1_400_000),
        unaidsRow('PLWH', 'country/CIV', LAST, 200_000),
        // A region the page leaves out.
        unaidsRow('PLWH', 'africa', LAST, 25_000_000),
    ],
    art: [
        unaidsRow('ART_COV', 'country/KEN', LAST, 87.3),
        unaidsRow('ART_COV', 'country/CIV', LAST, null),
    ],
    deaths: [
        unaidsRow('AIDS_DTH', 'country/KEN', FIRST, 30_000),
        unaidsRow('AIDS_DTH', 'country/KEN', LAST, 20_000),
    ],
});

/** The reads as the UN source answers them in full, and with a refusal of some places. */
const answered: RefusableReads = {
    plhiv: { data: { warnings: [] } },
    art: { data: { warnings: [] } },
};
const refusal = { data: { warnings: [{ code: 'un_system_unavailable' }] } };

test('the figures are the aid figures, named from the aid read, and UNAIDS for each country', () => {
    assert.deepStrictEqual(hivFromRows(refs.data, rows(), answered), {
        data: AID_DATA,
        unaids: {
            KEN: {
                plhiv: 1_400_000,
                art: 87.3,
                deaths: YEARS.map((year) =>
                    String(year) === FIRST ? 30_000 : String(year) === LAST ? 20_000 : null,
                ),
            },
            CIV: { plhiv: 200_000, art: null, deaths: YEARS.map(() => null) },
        },
    });
});

test('a build read whose labels or figures break a check fails', () => {
    const unlabelled = rows();

    unlabelled.aid = unlabelled.aid.map((row) =>
        row.financingProvider === 'country/GBR' ? { ...row, financingProvider_label: null } : row,
    );
    assert.throws(
        () => hivFromRows(refs.data, unlabelled, answered),
        (error) => error instanceof AidRowsError && error.code === 'aid_unlabelled',
    );

    // A country recipient that DFO marks residual, so its money counts as unallocated.
    const extra = rows();

    extra.aid = [
        ...extra.aid,
        {
            ...AID_READ_ROWS[0]!,
            financingRecipient: 'country/UGA',
            financingRecipient_label: 'Uganda',
            financingRecipient_party_kind: 'residual',
        },
    ];
    extra['aid/by-finance'] = byFinance(extra.aid);
    assert.throws(
        () => hivFromRows(refs.data, extra, answered),
        (error) =>
            error instanceof AidRowsError &&
            error.code === 'aid_checks_failed' &&
            error.checks.includes('aid_parties_not_countries'),
    );
});

test('a country the page keeps that the deaths read does not name fails the build', () => {
    const { deaths } = refs.data;
    const place = deaths.definition.roles.place.filter((each) => each !== 'country/KEN');
    const without = { ...deaths, definition: { ...deaths.definition, roles: { place } } };

    assert.throws(
        () => hivFromRows({ ...refs.data, deaths: without }, rows(), answered),
        (error) => error instanceof UnaidsRowsError && error.code === 'unaids_place_not_read',
    );
});

for (const read of ['plhiv', 'art'] as const) {
    test(`a refusal of places in ${read} fails the build when a country the page keeps has no row`, () => {
        const reads = { ...answered, [read]: refusal };
        const without = rows();

        without[read] = without[read].filter((row) => row.observationAbout !== 'country/KEN');

        // Greece and Slovenia have no row here either, and no HIV aid.
        assert.doesNotThrow(() => hivFromRows(refs.data, rows(), reads));
        assert.doesNotThrow(() => hivFromRows(refs.data, without, answered));
        assert.throws(
            () => hivFromRows(refs.data, without, reads),
            (error) => error instanceof UnaidsRowsError && error.code === 'unaids_place_refused',
        );
    });
}

test('the build reads every dataset of refs.json, the sums by finance from the aid read', () => {
    const sources = hivSources(refs.data);

    assert.deepEqual(Object.keys(sources).toSorted(), Object.keys(refs.data).toSorted());
    assert.deepEqual(sources['aid/by-finance'], {
        dataset: refs.data['aid/by-finance'].dataset,
        inputs: { aid: refs.data.aid.dataset },
        expects: ['combinations_missing'],
    });
});
