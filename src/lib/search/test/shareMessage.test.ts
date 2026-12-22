import assert from 'node:assert/strict';
import test from 'node:test';

import { shareFailureText as textOf, shareRefused } from '../shareMessage.ts';

type Mode = Parameters<typeof textOf>[0];

const shareFailureText = (mode: Mode, code: string | null) =>
    textOf(mode, shareRefused({ retryable: false }, code));

test('shareFailureText says an unavailable pin door is temporary', () => {
    const text = shareFailureText('snapshot', 'pin_unavailable');

    assert.notEqual(text, shareFailureText('snapshot', 'pin_refused'));
    assert.notEqual(text, shareFailureText('snapshot', 'unknown_code'));
});

test('shareFailureText words a v2 share refusal by its code and cause, in either mode', () => {
    const expired = shareFailureText('live', 'frame_unavailable:expired');
    const revoked = shareFailureText('live', 'frame_unavailable:revoked');

    assert.notEqual(expired, revoked);
    assert.equal(shareFailureText('snapshot', 'frame_unavailable:expired'), expired);
    assert.equal(shareFailureText('snapshot', 'frame_unavailable:unknown'), revoked);
    assert.notEqual(revoked, shareFailureText('live', null));
    assert.equal(
        shareFailureText('snapshot', 'service_unavailable'),
        shareFailureText('snapshot', 'pin_unavailable'),
    );
});

test('shareFailureText asks for a retry only where one can succeed', () => {
    const again = /try again/i;

    for (const mode of ['live', 'snapshot'] as const) {
        assert.match(textOf(mode, shareRefused(null, null)), again);
        assert.equal(
            textOf(mode, shareRefused({ retryable: true, detail: 'Wait a minute.' }, null)),
            'Wait a minute.',
        );
        assert.doesNotMatch(textOf(mode, shareRefused({ retryable: false }, null)), again);
    }

    const detail = 'Wait a minute.';

    assert.equal(
        textOf('snapshot', shareRefused({ retryable: true, detail }, 'backend_timeout')),
        detail,
    );
    assert.doesNotMatch(
        textOf('snapshot', shareRefused({ retryable: false, detail }, 'backend_timeout')),
        again,
    );

    // The code apis gives a request it refuses 400.
    assert.doesNotMatch(
        textOf('live', shareRefused({ retryable: false }, 'request_invalid')),
        again,
    );
});
