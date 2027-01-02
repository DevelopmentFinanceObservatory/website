import assert from 'node:assert/strict';
import test from 'node:test';

import { type GuestCheckStatus, setGuestCheck } from '../guestCheck.ts';
import { runTurn, type StreamRefusal } from '../studioClient.ts';

test('a question waits for the bot check, and leaves the page only once it passed', async (t) => {
    t.after(() => setGuestCheck('none'));

    const fetched = t.mock.method(globalThis, 'fetch', async () => new Response(''));
    const settle = () => new Promise((resolve) => setImmediate(resolve));
    const ask = (signal?: AbortSignal) => {
        const refusals: StreamRefusal[] = [];
        const turn = runTurn(
            'c1',
            'Aid to Kenya',
            {
                onFrame: () => {},
                onRefusal: (refusal) => {
                    refusals.push(refusal);

                    return true;
                },
            },
            signal,
        );

        return { turn, refusals };
    };

    setGuestCheck('pending');
    const early = ask();
    await settle();
    assert.equal(fetched.mock.callCount(), 0);
    setGuestCheck('passed');
    await early.turn;
    assert.equal(fetched.mock.callCount(), 1);

    for (const status of ['failed', 'limited', 'off'] satisfies GuestCheckStatus[]) {
        setGuestCheck('pending');
        const { turn, refusals } = ask();
        setGuestCheck(status);
        await turn;
        assert.equal(refusals[0]?.proxy?.code, 'guest_verification_required', status);
    }

    setGuestCheck('pending');
    const stop = new AbortController();
    const stopped = ask(stop.signal);
    stop.abort();
    await assert.rejects(stopped.turn, { name: 'AbortError' });
    setGuestCheck('passed');
    await settle();
    assert.equal(fetched.mock.callCount(), 1);
});
