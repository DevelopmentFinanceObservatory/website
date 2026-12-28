import assert from 'node:assert/strict';
import test from 'node:test';

import { downloadFailureMessage } from '../downloadMessage.ts';
import { mintDataset } from '../searchClient.ts';

for (const retryable of [false, true]) {
    test(`a 422 member_not_resolvable, retryable ${retryable}, says to search again`, async (t) => {
        t.mock.method(
            globalThis,
            'fetch',
            async () =>
                new Response(
                    JSON.stringify({
                        code: 'member_not_resolvable',
                        retryable,
                        detail: 'resolved set differs from the posted list',
                    }),
                    { status: 422, headers: { 'content-type': 'application/json' } },
                ),
        );

        const error = await mintDataset({ spec_id: 'spec-1', format: 'csv' }).catch((e) => e);

        assert.equal(
            downloadFailureMessage(error),
            'This data has changed since you searched. Search again to download it.',
        );
    });
}

test('an unmapped refusal shows its own detail', () => {
    assert.equal(downloadFailureMessage(new Error('boom')), 'boom.');
});

test('a failed build asks for another try only where the API says one can succeed', () => {
    const said = 'This download failed while it was being prepared.';

    for (const [retryable, message] of [
        [true, `${said} Try again in a minute.`],
        [false, said],
    ] as const) {
        const error = Object.assign(new Error('boom'), { code: 'operation_failed', retryable });

        assert.equal(downloadFailureMessage(error), message);
    }
});

test('a retryable failure also says when to try again', () => {
    for (const [code, said] of [
        ['service_unavailable', 'It failed. Try again in a minute.'],
        ['allowance_exhausted', 'It failed. Try again tomorrow.'],
    ] as const) {
        const error = Object.assign(new Error('It failed.'), { code, retryable: true });

        assert.equal(downloadFailureMessage(error), said);
    }
});
