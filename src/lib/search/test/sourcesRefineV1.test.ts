import assert from 'node:assert/strict';
import test from 'node:test';

import { refineItems, refineKey } from '../refineMenu.ts';
import { partSourceRows } from '../sources.ts';
import { kenya } from './fixtures/kenya-sources.ts';
import { servedAnswer, type ServedAnswer } from './fixtures/served-answer.ts';
import { servedAid } from './fixtures/served-options.ts';

test('Refine lists source rows only while no source token shows', () => {
    const answer = servedAnswer(servedAid);
    const items = (plan: ServedAnswer['plan'], sourceRows: ReturnType<typeof partSourceRows>) =>
        refineItems({
            ...answer,
            plan,
            parts: answer.parts.map((part) => ({ ...part, sourceRows })),
            entityOptionsBySpec: {},
        }).filter((item) => item.kind === 'dataset');
    // A source token that states no binding: the part binds no source slot, and the token's
    // menu lists the rows.
    const slotless = answer.plan.map((token) =>
        token.kind === 'slot' && token.axis === 'source'
            ? { ...token, binding_ref: null, states: [] }
            : token,
    );
    const tokenless = answer.plan.filter(
        (token) => !(token.kind === 'slot' && token.axis === 'source'),
    );
    const rows = partSourceRows({ sources: kenya });

    // The source token's own menu lists them.
    assert.deepEqual(items(answer.plan, rows), []);
    assert.deepEqual(items(slotless, rows), []);
    assert.deepEqual(items(tokenless, []), []);
    // A list holding only the answer's own row offers nothing.
    assert.deepEqual(items(tokenless, [rows[1]]), []);

    const [item] = items(tokenless, rows);

    assert.equal(item.key, refineKey(0, 'dataset:'));
    assert.equal(item.kind === 'dataset' && item.rows[2].key, kenya[2].key);
});
