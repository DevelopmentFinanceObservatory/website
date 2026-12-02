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
    const years = { periodStart: '2021', periodEnd: '2025', periodGrain: 'year' } as const;

    assert.deepEqual(periodRow({ ...years, latestPeriods: 5 }), {
        label: 'Years',
        value: 'Latest 5 years (2021–2025)',
    });
    // A bar chart or stat card over the latest period alone.
    assert.deepEqual(
        periodRow({
            periodStart: '2025',
            periodEnd: '2025',
            periodGrain: 'year',
            latestPeriods: 1,
        }),
        { label: 'Years', value: 'Latest 1 year (2025)' },
    );
    assert.deepEqual(
        periodRow({
            periodStart: '2025-01',
            periodEnd: '2025-12',
            periodGrain: 'month',
            latestPeriods: 12,
        }),
        { label: 'Period', value: 'Latest 12 months (2025-01–2025-12)' },
    );
    assert.deepEqual(
        periodRow({
            periodStart: '2025-03-01',
            periodEnd: '2025-03-30',
            periodGrain: 'day',
            latestPeriods: 30,
        }),
        { label: 'Period', value: 'Latest 30 days (2025-03-01–2025-03-30)' },
    );
    // A fixed window is its span, labelled by its grain.
    assert.deepEqual(periodRow(years), { label: 'Years', value: '2021–2025' });
    assert.deepEqual(
        periodRow({ periodStart: '2023-01', periodEnd: '2023-06', periodGrain: 'month' }),
        { label: 'Period', value: '2023-01–2023-06' },
    );
    // A span without a grain is a period.
    assert.deepEqual(periodRow({ periodStart: '2021', periodEnd: '2025', latestPeriods: 5 }), {
        label: 'Period',
        value: '2021–2025',
    });
    // The period fields win over the span a card was saved with.
    assert.deepEqual(periodRow(years, { start: '2022', end: '2025' }), {
        label: 'Years',
        value: '2021–2025',
    });
    // A card saved without period fields shows its saved span, labelled by its grain.
    assert.deepEqual(periodRow({}, { start: '2022', end: '2025' }), {
        label: 'Years',
        value: '2022–2025',
    });
    assert.deepEqual(periodRow({}, { start: '2022-01', end: '2022-06', grain: 'month' }), {
        label: 'Period',
        value: '2022-01–2022-06',
    });
    // No window, or half of one, has no row, whatever else is known.
    assert.equal(periodRow({ latestPeriods: 5, periodGrain: 'year' }), null);
    assert.equal(periodRow({ periodStart: '2021', periodGrain: 'year' }), null);
    assert.equal(periodRow({}, null), null);
});
