import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';

import { searchV2Enabled } from '../searchV2Setting.ts';

const saved = {
    search: process.env.V2_SEARCH_ENABLED,
    versions: process.env.V2_VERSIONS_ENABLED,
};

const set = (name: string, value: string | undefined) => {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
};

afterEach(() => {
    set('V2_SEARCH_ENABLED', saved.search);
    set('V2_VERSIONS_ENABLED', saved.versions);
});

test('searchV2Enabled is off with neither setting in the environment', () => {
    set('V2_SEARCH_ENABLED', undefined);
    set('V2_VERSIONS_ENABLED', undefined);

    assert.equal(searchV2Enabled(), false);
});

test('searchV2Enabled is on only when both settings are exactly true', () => {
    const cases: [string | undefined, string | undefined, boolean][] = [
        [undefined, 'true', false],
        ['', 'true', false],
        ['false', 'true', false],
        ['1', 'true', false],
        ['TRUE', 'true', false],
        [' true', 'true', false],
        ['true', undefined, false],
        ['true', 'false', false],
        ['true', 'true', true],
    ];

    for (const [search, versions, expected] of cases) {
        set('V2_SEARCH_ENABLED', search);
        set('V2_VERSIONS_ENABLED', versions);

        assert.equal(searchV2Enabled(), expected, `${search} with versions ${versions}`);
    }
});
