import assert from 'node:assert/strict';
import test from 'node:test';

import {
    FILTER_VISIBLE_THRESHOLD,
    filterOptionsByQuery,
    optionFilterCount,
    shouldShowOptionFilter,
} from '../pickerState.ts';

test('shouldShowOptionFilter is false at and below the threshold, true past it', () => {
    assert.equal(shouldShowOptionFilter(FILTER_VISIBLE_THRESHOLD), false);
    assert.equal(shouldShowOptionFilter(FILTER_VISIBLE_THRESHOLD + 1), true);
    assert.equal(shouldShowOptionFilter(0), false);
});

test('filterOptionsByQuery matches case-insensitively against the caller label', () => {
    const options = ['Kenya', 'Ethiopia', 'Germany'];
    const getLabel = (o: string) => o;

    assert.deepEqual(filterOptionsByQuery(options, 'ken', getLabel), ['Kenya']);
    assert.deepEqual(filterOptionsByQuery(options, 'KEN', getLabel), ['Kenya']);
    assert.deepEqual(filterOptionsByQuery(options, '', getLabel), options);
    assert.deepEqual(filterOptionsByQuery(options, '   ', getLabel), options);
    assert.deepEqual(filterOptionsByQuery(options, 'zzz', getLabel), []);
});

test('optionFilterCount names the shown share of the list, or the total while nothing is hidden', () => {
    assert.equal(optionFilterCount(12, 216), '12 of 216 listed');
    assert.equal(optionFilterCount(0, 1450), '0 of 1,450 listed');
    assert.equal(optionFilterCount(216, 216), '216 listed');
});
