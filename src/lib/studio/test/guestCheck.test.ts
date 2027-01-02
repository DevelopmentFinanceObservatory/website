import assert from 'node:assert/strict';
import test from 'node:test';

import { guestAccess, retryGuestCheck, setGuestCheck } from '../guestCheck.ts';

const settled = async (promise: Promise<unknown>) => {
    const waiting = Symbol();
    const first = await Promise.race([
        promise,
        new Promise((resolve) => setImmediate(resolve, waiting)),
    ]);

    return first === waiting ? 'waiting' : first;
};

test('a question waits through failed checks, and a Stop or leaving drops it', async (t) => {
    t.after(() => setGuestCheck('none'));

    const stop = new AbortController();

    setGuestCheck('pending');
    const question = guestAccess(new AbortController().signal);
    const stopped = guestAccess(stop.signal);

    assert.equal(await settled(question), 'waiting');
    setGuestCheck('failed');
    assert.equal(await settled(question), 'waiting');
    stop.abort();
    assert.equal(await settled(stopped), false);
    retryGuestCheck();
    setGuestCheck('passed');
    assert.equal(await settled(question), true);

    setGuestCheck('pending');
    const left = guestAccess(new AbortController().signal);
    setGuestCheck('none');
    setGuestCheck('pending');
    setGuestCheck('passed');
    assert.equal(await settled(left), false);

    setGuestCheck('pending');
    const refused = guestAccess(new AbortController().signal);
    setGuestCheck('limited');
    assert.equal(await settled(refused), false);
});
