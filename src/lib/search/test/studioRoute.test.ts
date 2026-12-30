/** `studioRoute.ts`: whether a visitor is a guest, and the free prompts they used. */
import assert from 'node:assert/strict';
import test from 'node:test';

import { guestPromptsSeen, visitorIsGuest } from '../studioRoute.ts';

test('guestPromptsSeen reads a guest count, leaves storage alone for an account, and survives blocked storage', () => {
    const reads: string[] = [];
    const storage = () => ({
        getItem: (key: string) => {
            reads.push(key);

            return `${new Date().toISOString().slice(0, 10)} 3`;
        },
    });
    const blocked = () => {
        throw new DOMException('The operation is insecure.', 'SecurityError');
    };

    assert.deepEqual(
        [
            guestPromptsSeen({ guest: true, storage }),
            guestPromptsSeen({ guest: false, storage }),
            guestPromptsSeen({ guest: true, storage: blocked }),
        ],
        [3, 0, 0],
    );
    assert.equal(reads.length, 1);
});

test('visitorIsGuest counts a failed session read as a guest', async (t) => {
    const cases: [string, () => Promise<unknown>, boolean][] = [
        ['no session', async () => null, true],
        ['a session', async () => ({ user: { id: 'u1' } }), false],
        ['a failed read', async () => Promise.reject(new Error('auth database down')), true],
    ];

    for (const [name, read, expected] of cases) {
        await t.test(name, async () => {
            t.mock.method(console, 'error', () => {});
            assert.equal(await visitorIsGuest(read), expected);
        });
    }
});
