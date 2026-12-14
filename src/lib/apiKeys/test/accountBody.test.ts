import assert from 'node:assert/strict';
import test from 'node:test';

import { MAX_ACCOUNT_BODY_BYTES, readAccountBody } from '../accountBody.ts';

const post = (body: string) => new Request('https://example.org/', { method: 'POST', body });

test('a body up to the cap is parsed, a body that is not JSON reads as null', async () => {
    const label = 'x'.repeat(MAX_ACCOUNT_BODY_BYTES - '{"label":""}'.length);

    assert.deepEqual(await readAccountBody(post(JSON.stringify({ label }))), {
        ok: true,
        body: { label },
    });
    assert.deepEqual(await readAccountBody(post('not json')), { ok: true, body: null });
});

test('a body one byte over the cap is refused unread', async () => {
    const label = 'x'.repeat(MAX_ACCOUNT_BODY_BYTES + 1 - '{"label":""}'.length);

    assert.deepEqual(await readAccountBody(post(JSON.stringify({ label }))), {
        ok: false,
        reason: 'too_large',
    });
});
