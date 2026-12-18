import assert from 'node:assert/strict';
import test from 'node:test';

import { shareFailureText } from '../shareMessage.ts';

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
