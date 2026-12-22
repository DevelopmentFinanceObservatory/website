/**
 * `sessionTitle.ts`: which titles the harness may replace, also once saved,
 * shared, forked or kept through a guest's sign-in, and what an unnamed
 * session shows.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { stashGuestSession, takeGuestSession } from '../../studio/guestStash.ts';
import { forkOf, openedSave } from '../fork.ts';
import type { SavedConversation } from '../history.ts';
import {
    liveTitle,
    savedTitle,
    type SessionTitle,
    titleOfSave,
    withWrittenTitle,
} from '../sessionTitle.ts';
import { pruneForShare } from '../sharePrune.ts';

import type { ChatState } from '@/components/organisms/Studio/hooks/useChat';

const QUESTION = 'How much health aid did Kenya get?';
const LONG = 'How much aid? '.repeat(40).trim();

const save = (
    fields: Pick<SavedConversation, 'title' | 'titleWritten'>,
    question = QUESTION,
): SavedConversation => ({
    id: 'conv-1',
    sessionId: 'harness-1',
    ...fields,
    updatedAt: 1,
    messages: [
        { role: 'user', text: question },
        { role: 'bot', text: 'Here.' },
    ],
    widgets: [],
    turnCount: 1,
    pinnedIds: [],
    removedIds: [],
    layout: {},
});

const reader = (text: string): SessionTitle => ({ text, by: 'reader' });
const harness = (text: string): SessionTitle => ({ text, by: 'harness' });

// The ways a save is read back.
const guestTrip = (saved: SavedConversation) => {
    const held = new Map<string, string>();
    const storage = () => ({
        getItem: (key: string) => held.get(key) ?? null,
        setItem: (key: string, value: string) => void held.set(key, value),
        removeItem: (key: string) => void held.delete(key),
    });

    stashGuestSession(storage, saved);

    return takeGuestSession(storage)!;
};
const READS: Record<string, (saved: SavedConversation) => SavedConversation> = {
    'a reload': (saved) => openedSave(JSON.parse(JSON.stringify(saved))),
    'a share': (saved) => pruneForShare(saved, 'conversation'),
    'a fork of a share': (saved) => {
        const shared = pruneForShare(saved, 'conversation');

        return openedSave({ ...shared, ...forkOf(shared) });
    },
    'a sign-in': guestTrip,
};

for (const [name, read] of Object.entries(READS)) {
    test(`a title and who gave it come back from ${name}`, () => {
        for (const [title, question] of [
            [null, QUESTION],
            [null, LONG],
            [harness('Health aid to Kenya'), QUESTION],
            [reader('My notes'), QUESTION],
            // Typed out by the reader, the first question is a name too.
            [reader(QUESTION), QUESTION],
            [harness(QUESTION), QUESTION],
        ] as const) {
            const saved = save(savedTitle(title, question), question);

            assert.deepEqual(titleOfSave(read(saved)), title);
        }
    });
}

test('a canvas share keeps who gave the title, with no transcript to tell it by', () => {
    const shared = pruneForShare(
        save(savedTitle(harness('Health aid to Kenya'), QUESTION)),
        'canvas',
    );

    assert.deepEqual(titleOfSave(shared), harness('Health aid to Kenya'));
});

test('a save with no origin is the reader’s unless its title is the first question', () => {
    assert.deepEqual(titleOfSave(save({ title: 'My notes' })), reader('My notes'));
    assert.equal(titleOfSave(save({ title: QUESTION })), null);
    assert.equal(titleOfSave(save({ title: LONG.slice(0, 400) }, LONG)), null);
});

test('a written title replaces every title but the reader’s', () => {
    assert.deepEqual(withWrittenTitle(null, 'Debt'), harness('Debt'));
    assert.deepEqual(withWrittenTitle(harness('Aid'), 'Debt'), harness('Debt'));
    assert.deepEqual(withWrittenTitle(reader('Aid'), 'Debt'), reader('Aid'));
});

test('an unnamed session shows a placeholder until its first turn ends', () => {
    type Chat = Parameters<typeof liveTitle>[2];
    const user = { role: 'user', text: QUESTION } as const;
    const chat = (fields: Partial<Chat>): Chat => ({
        messages: [user, { role: 'bot', text: '' }],
        thinking: false,
        clarify: null,
        plan: null,
        ...fields,
    });
    const plan = (live: boolean) => ({ live }) as ChatState['plan'];
    const running = chat({ thinking: true });

    for (const [state, shown] of [
        [running, 'New session'],
        [chat({ plan: plan(true) }), 'New session'],
        [chat({ clarify: {} as ChatState['clarify'] }), 'New session'],
        // An answer to a pause continues the first turn.
        [
            chat({
                thinking: true,
                messages: [...running.messages, { ...user, answer: true }],
            }),
            'New session',
        ],
        [chat({}), QUESTION],
        [chat({ plan: plan(false) }), QUESTION],
        [chat({ thinking: true, messages: [...running.messages, user] }), QUESTION],
        [chat({ thinking: true, messages: [] }), QUESTION],
    ] as const) {
        assert.equal(liveTitle(null, QUESTION, state), shown);
    }

    assert.equal(liveTitle(reader('My notes'), QUESTION, running), 'My notes');
    assert.equal(liveTitle(harness('Debt'), QUESTION, running), 'Debt');
});
