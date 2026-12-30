import assert from 'node:assert/strict';
import test from 'node:test';

import refs from '../_data/refs.json' with { type: 'json' };

import { countsSources } from './derive.ts';
import { loadRefresh } from './refresh.ts';

test('the browser reads again the sources the build reads', async () => {
    const { sources } = await loadRefresh();

    // As _lib/build.ts reads them.
    assert.deepEqual(sources, countsSources(refs.data));
});
