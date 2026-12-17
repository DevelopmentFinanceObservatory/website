import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';

import { studioSeedEnabled } from '../studioSeedSetting.ts';

const saved = process.env.V2_STUDIO_SEED_ENABLED;

afterEach(() => {
    if (saved === undefined) delete process.env.V2_STUDIO_SEED_ENABLED;
    else process.env.V2_STUDIO_SEED_ENABLED = saved;
});

test('studioSeedEnabled is on only for exactly true', () => {
    const cases: [string | undefined, boolean][] = [
        [undefined, false],
        ['', false],
        ['false', false],
        ['1', false],
        ['TRUE', false],
        [' true', false],
        ['true', true],
    ];

    for (const [value, expected] of cases) {
        if (value === undefined) delete process.env.V2_STUDIO_SEED_ENABLED;
        else process.env.V2_STUDIO_SEED_ENABLED = value;

        assert.equal(studioSeedEnabled(), expected, String(value));
    }
});
