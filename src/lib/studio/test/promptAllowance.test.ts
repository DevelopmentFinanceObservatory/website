/**
 * The `studio.prompt` event and the guest limit every Studio prompt passes:
 * typed text and clicked chips alike.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import {
    addGuestPrompts,
    GUEST_PROMPTS,
    GUEST_PROMPTS_KEY,
    guestOutOfPrompts,
    guestPromptAllowance,
    guestPromptsUsed,
    promptEvent,
} from '../promptAllowance.ts';

test('promptEvent: a guest with no free prompt left sends nothing, queued prompts included', () => {
    assert.equal(
        promptEvent({
            guest: true,
            allowance: GUEST_PROMPTS,
            used: GUEST_PROMPTS,
            queued: 0,
            sent: 3,
        }),
        null,
    );
    assert.equal(
        promptEvent({
            guest: true,
            allowance: GUEST_PROMPTS,
            used: GUEST_PROMPTS - 1,
            queued: 1,
            sent: 3,
            intent: 'apply_choice',
        }),
        null,
    );
});

test('promptEvent: a signed-in user is never walled', () => {
    assert.deepEqual(
        promptEvent({
            guest: false,
            allowance: GUEST_PROMPTS,
            used: 99,
            queued: 2,
            sent: 7,
            length: 12,
        }),
        {
            turn: 10,
            intent: 'follow_up',
            length: 12,
            guest: false,
        },
    );
});

test('promptEvent: the first prompt is new, a later one a follow-up, unless an intent is given', () => {
    assert.equal(
        promptEvent({ guest: true, allowance: GUEST_PROMPTS, used: 0, queued: 0, sent: 0 })?.intent,
        'new',
    );
    assert.equal(
        promptEvent({ guest: true, allowance: GUEST_PROMPTS, used: 1, queued: 0, sent: 1 })?.intent,
        'follow_up',
    );
    assert.equal(
        promptEvent({
            guest: true,
            allowance: GUEST_PROMPTS,
            used: 1,
            queued: 0,
            sent: 1,
            intent: 'edit',
        })?.intent,
        'edit',
    );
});

test('promptEvent: a chip counts as a turn, with its intent and no length', () => {
    assert.deepEqual(
        promptEvent({
            guest: true,
            allowance: GUEST_PROMPTS,
            used: 1,
            queued: 1,
            sent: 1,
            intent: 'apply_choice',
        }),
        { turn: 3, intent: 'apply_choice', guest: true },
    );
});

test('promptEvent: a picked example carries its source, and a typed prompt none', () => {
    for (const source of ['example', 'availability', 'search_example'] as const) {
        assert.equal(
            promptEvent({
                guest: false,
                allowance: GUEST_PROMPTS,
                used: 0,
                queued: 0,
                sent: 0,
                length: 40,
                source,
            })?.source,
            source,
        );
    }

    assert.ok(
        !(
            'source' in
            promptEvent({
                guest: false,
                allowance: GUEST_PROMPTS,
                used: 0,
                queued: 0,
                sent: 0,
                length: 4,
            })!
        ),
    );
});

test("guestPromptAllowance reads the deployment's number, and refuses one it cannot use", () => {
    assert.equal(guestPromptAllowance(''), GUEST_PROMPTS);
    assert.equal(guestPromptAllowance('500'), 500);
    for (const value of ['0', '-1', '2.5', 'many']) {
        assert.throws(() => guestPromptAllowance(value));
    }
    assert.equal(guestOutOfPrompts({ guest: true, used: GUEST_PROMPTS, allowance: 500 }), false);
});

// Studio writes the count under this key; Get Data reads it to decide whether
// a move to Studio would reach the guest wall.
test("guestPromptsUsed reads the UTC day's count, and 0 for another day, no day or no count", () => {
    const now = new Date('2026-01-05T23:30:00-05:00');
    const storage = (value: string | null) => ({
        getItem: (key: string) => (key === GUEST_PROMPTS_KEY ? value : null),
    });

    for (const [value, used] of [
        ['2026-01-06 3', 3],
        ['2026-01-05 5', 0],
        ['5', 0],
        ['2026-01-06 x', 0],
        ['garbled', 0],
        [null, 0],
    ] as const) {
        assert.equal(guestPromptsUsed(storage(value), now), used, String(value));
    }
});

// Studio counts its transcript's prompts through it, and Get Data the
// prompt of a turn it started that Studio did not adopt.
test('addGuestPrompts adds to the count of the day, never takes it below 0, and leaves blocked storage alone', () => {
    const stored = new Map<string, string>();
    const storage = {
        getItem: (key: string) => stored.get(key) ?? null,
        setItem: (key: string, value: string) => void stored.set(key, value),
    };

    const monday = new Date('2026-01-05T23:59:00Z');
    const tuesday = new Date('2026-01-06T00:01:00Z');

    addGuestPrompts(() => storage, 1, monday);
    assert.equal(guestPromptsUsed(storage, monday), 1);
    addGuestPrompts(() => storage, 4, monday);
    assert.equal(guestPromptsUsed(storage, monday), 5);
    assert.equal(guestPromptsUsed(storage, tuesday), 0);
    addGuestPrompts(() => storage, 1, tuesday);
    assert.equal(guestPromptsUsed(storage, tuesday), 1);
    addGuestPrompts(() => storage, -5, tuesday);
    assert.equal(guestPromptsUsed(storage, tuesday), 0);
    assert.doesNotThrow(() =>
        addGuestPrompts(() => {
            throw new DOMException('blocked', 'SecurityError');
        }, 1),
    );
    assert.doesNotThrow(() =>
        addGuestPrompts(
            () => ({
                getItem: () => null,
                setItem: () => {
                    throw new DOMException('full', 'QuotaExceededError');
                },
            }),
            1,
        ),
    );
});
