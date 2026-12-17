import assert from 'node:assert/strict';
import test from 'node:test';

import {
    ComponentAccountError,
    pendingGuestMove,
    syncComponentAccount,
} from '../componentAccounts.ts';

const APIS = 'https://apis.example.org';
const user = 'provider-user-123';
const guest = 'guest_abcdefghijklmnopqrstuvwxyz';

test('a guest move retries the same request after transport failure and a busy response', async () => {
    const attempts: { url: string; body: unknown; credential: string | null }[] = [];

    await syncComponentAccount(
        { kind: 'move-guest', userId: user, guest },
        async (url, init) => {
            attempts.push({
                url: String(url),
                body: JSON.parse(String(init?.body)),
                credential: new Headers(init?.headers).get('authorization'),
            });

            if (attempts.length === 1) throw Error('connection lost');

            return new Response(null, { status: attempts.length === 2 ? 503 : 200 });
        },
        APIS,
    );

    assert.deepEqual(
        attempts,
        Array.from({ length: 3 }, () => ({
            url: `${APIS}/internal/components/move-guest`,
            body: { user, guest },
            credential: null,
        })),
    );
});

test('deletion targets the same authenticated account and surfaces a permanent refusal', async () => {
    let calls = 0;

    await assert.rejects(
        syncComponentAccount(
            { kind: 'delete-account', userId: user },
            async (url, init) => {
                calls++;
                assert.equal(url, `${APIS}/internal/components/delete-account`);
                assert.deepEqual(JSON.parse(String(init?.body)), { user });
                assert.equal(init?.method, 'POST');

                return new Response(null, { status: 403 });
            },
            APIS,
        ),
        (error) => error instanceof ComponentAccountError && error.status === 403,
    );

    assert.equal(calls, 1);
});

test('a pending move is bound to the signed-in user and expires', () => {
    const signedValue = JSON.stringify([user, guest, 200]);

    assert.deepEqual(pendingGuestMove(signedValue, user, 199), { user, guest, expires: 200 });
    assert.equal(pendingGuestMove(signedValue, user, 200), undefined);
    assert.equal(pendingGuestMove(signedValue, 'other-user', 100), undefined);
    assert.equal(pendingGuestMove(false, user, 100), undefined);
    assert.equal(
        pendingGuestMove(JSON.stringify([user, 'not-a-guest', 200]), user, 100),
        undefined,
    );
});
