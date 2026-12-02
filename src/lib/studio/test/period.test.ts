/**
 * `formatPeriod`: an ISO 8601 interval reads with an en dash, any other
 * period as it is. `formatWindow`: a window of one period reads once.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { formatPeriod, formatWindow, yearsDetail } from '../period.ts';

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

test('yearsDetail counts the periods of a rolling window in the period word of its data', () => {
    const rolling = (start: string, end: string) =>
        yearsDetail({ years: { start, end }, periodMode: 'rolling' });
    const years = { start: '2021', end: '2025' };

    assert.equal(rolling('2021', '2025'), 'Latest 5 years (2021–2025)');
    assert.equal(rolling('2025', '2025'), 'Latest 1 year (2025)');
    assert.equal(rolling('2025-01', '2025-12'), 'Latest 12 periods (2025-01–2025-12)');
    assert.equal(yearsDetail({ years, periodMode: 'fixed' }), '2021–2025');
    assert.equal(yearsDetail({ years }), '2021–2025');
    assert.equal(yearsDetail({ years: null, periodMode: 'rolling' }), null);
});
