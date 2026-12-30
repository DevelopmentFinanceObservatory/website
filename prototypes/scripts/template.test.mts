import assert from 'node:assert/strict';
import test from 'node:test';

import type { Row } from '@developmentfinance/client/types';

import { deriveSeries } from '../template/_lib/build.ts';

/** The parts of the read deriveSeries reads. */
const reads = {
    series: {
        data: { sentence: 'Sentence.', citation: { sources: [{ label: 'OECD DAC1' }] } },
        facts: { inputs: {}, dataBuiltAt: '2026-12-28T06:12:00Z' },
    },
} as unknown as Parameters<typeof deriveSeries>[1];

const row = (year: number, value: Row['value']): Row => ({
    financingProvider: 'country/DEU',
    financingProvider_label: 'Germany',
    time_period: year,
    value,
});

test('the template cites its read and leaves out rows whose value is not a finite number', () => {
    const series = deriveSeries(
        { series: [row(2021, 2), row(2020, 1), row(2022, null), row(2023, Number.NaN)] },
        reads,
    );

    assert.deepEqual(series.points, [
        { year: 2020, value: 1 },
        { year: 2021, value: 2 },
    ]);
    assert.equal(series.citation, 'OECD DAC1 (2026), via the Development Finance Observatory');
});

test('the template refuses rows with no value for its provider', () => {
    assert.throws(() => deriveSeries({ series: [row(2022, null)] }, reads));
});
