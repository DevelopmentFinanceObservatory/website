import assert from 'node:assert/strict';
import test from 'node:test';

import {
    shareFailure,
    shareRefused,
    SNAPSHOT_REFUSALS,
    VERSION_REFUSALS,
} from '../shareMessage.ts';

type Mode = Parameters<typeof shareFailure>[0];

const DETAIL = 'Wait a minute.';

const textOf = (mode: Mode, code: string | null, retryable = false) =>
    shareFailure(mode, shareRefused({ retryable, detail: DETAIL }, code)).text;

test('shareFailure says a snapshot the data platform cannot keep for now is temporary', () => {
    const text = textOf('snapshot', 'service_unavailable', true);

    assert.notEqual(text, textOf('snapshot', 'service_unavailable'));
    assert.notEqual(text, DETAIL);
    assert.equal(textOf('live', 'service_unavailable', true), DETAIL);
});

test('shareFailure words a v2 share refusal by its code and cause, in either mode', () => {
    const expired = textOf('live', 'frame_unavailable:expired');
    const revoked = textOf('live', 'version_withdrawn:revoked');

    assert.notEqual(expired, revoked);
    assert.equal(textOf('snapshot', 'frame_unavailable:expired'), expired);
    assert.notEqual(textOf('snapshot', 'frame_unavailable:unknown'), revoked);
    assert.notEqual(revoked, textOf('live', null));
});

test('shareFailure asks for a retry exactly where one can succeed, whatever the code', () => {
    const known = { ...SNAPSHOT_REFUSALS, ...VERSION_REFUSALS };
    const finals = new Set(Object.values(known).map((sentences) => sentences.final));
    const retries = new Set(Object.values(known).map((sentences) => sentences.retry));

    for (const mode of ['live', 'snapshot'] as const) {
        // `request_invalid` is the code apis gives a request it refuses 400.
        for (const code of [...Object.keys(known), 'backend_timeout', 'request_invalid', null]) {
            const passing = shareFailure(mode, shareRefused({ retryable: true }, code));
            const lasting = shareFailure(mode, shareRefused({ retryable: false }, code));

            assert.equal(passing.asksRetry, true, `${mode} ${code}`);
            assert.equal(finals.has(passing.text), false, `${mode} ${code}`);
            assert.equal(lasting.asksRetry, false, `${mode} ${code}`);
            assert.equal(retries.has(lasting.text), false, `${mode} ${code}`);
            assert.notEqual(passing.text, lasting.text, `${mode} ${code}`);
        }

        // No answer is worth a retry, and the route's own sentence is shown
        // only with one.
        assert.equal(shareFailure(mode, shareRefused(null, null)).asksRetry, true);
        assert.equal(textOf(mode, 'backend_timeout', true), DETAIL);
        assert.notEqual(textOf(mode, 'backend_timeout'), DETAIL);
    }
});
