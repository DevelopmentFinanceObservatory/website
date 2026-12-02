/**
 * `formatPeriod`: an ISO 8601 interval reads with an en dash, any other
 * period as it is. `formatWindow`: a window of one period reads once.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { formatPeriod, formatWindow, periodRow } from '../period.ts';

const CASES: [string, string, string][] = [
    ['year point', '2023', '2023'],
    ['month point', '2023-04', '2023-04'],
    ['year span', '2018/2022', '2018–2022'],
    ['month span', '2018-01/2022-12', '2018-01–2022-12'],
    ['day span', '2018-01-05/2022-12-31', '2018-01-05–2022-12-31'],
    ['empty', '', ''],
];

for (const [name, period, expected] of CASES) {
    test(`formatPeriod: ${name}`, () => {
        assert.equal(formatPeriod(period), expected);
    });
}

test('formatWindow: one period once, a span with an en dash between its ends', () => {
    assert.equal(formatWindow({ start: '2024', end: '2024' }), '2024');
    assert.equal(formatWindow({ start: '2020', end: '2024' }), '2020–2024');
});

test('periodRow words a latest window by its count and grain, and any other window as its span', () => {
    const window = { start: '2021', end: '2025' };
    const latest = (patch: object) => periodRow({ years: window, ...patch });

    assert.deepEqual(latest({ latestPeriods: 5, periodGrain: 'year' }), {
        label: 'Years',
        value: 'Latest 5 years (2021–2025)',
    });
    assert.deepEqual(
        periodRow({
            years: { start: '2025', end: '2025' },
            latestPeriods: 1,
            periodGrain: 'year',
        }),
        { label: 'Years', value: 'Latest 1 year (2025)' },
    );
    assert.deepEqual(
        periodRow({
            years: { start: '2025-01', end: '2025-12' },
            latestPeriods: 12,
            periodGrain: 'month',
        }),
        { label: 'Period', value: 'Latest 12 months (2025-01–2025-12)' },
    );
    assert.deepEqual(
        periodRow({
            years: { start: '2025-03-01', end: '2025-03-30' },
            latestPeriods: 30,
            periodGrain: 'day',
        }),
        { label: 'Period', value: 'Latest 30 days (2025-03-01–2025-03-30)' },
    );
    // A grain the platform does not name keeps the span.
    assert.deepEqual(periodRow({ years: window, latestPeriods: 4, periodGrain: 'quarter' }), {
        label: 'Period',
        value: '2021–2025',
    });
    // Rolling without a latest count, a fixed card and a card with no mode keep the span.
    assert.deepEqual(latest({ periodMode: 'rolling' }), { label: 'Years', value: '2021–2025' });
    assert.deepEqual(latest({ periodMode: 'fixed' }), { label: 'Years', value: '2021–2025' });
    assert.deepEqual(latest({}), { label: 'Years', value: '2021–2025' });
    assert.equal(periodRow({ years: null, latestPeriods: 5, periodGrain: 'year' }), null);
});
