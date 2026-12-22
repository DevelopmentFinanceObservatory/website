import assert from 'node:assert/strict';
import { test } from 'node:test';

import { keptWords } from '../titleWords.ts';

for (const [from, to, kept] of [
    [
        'Debt in Nigeria and Sierra Leone',
        'Debt in Nigeria, Sierra Leone and Guatemala',
        [0, 1, 2, 4, 5, null, null],
    ],
    ['GDP of India', 'GDP of Kenya', [0, 1, null]],
    ['Aid to Kenya and Mali', 'Aid to Mali', [0, 1, 4]],
    ['New session', 'Aid to Guatemala', null],
    ['Debt in Nigeria, Sierra Leone and Guatemala', 'Aid to Guatemala', null],
    ['GDP of India', 'Aid to India', null],
] as const) {
    test(`“${from}” to “${to}” keeps ${kept ? 'the words they share' : 'nothing'}`, () => {
        assert.deepEqual(keptWords(from.split(' '), to.split(' ')), kept);
    });
}
