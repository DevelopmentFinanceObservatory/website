import assert from 'node:assert/strict';
import test from 'node:test';

import type { SavedConversation } from '../history.ts';
import type { SaveOutcome } from '../historyClient.ts';
import { changesOf, type ConversationSave, withChanges } from '../saveChanges.ts';
import { createSaveQueue } from '../saveQueue.ts';

const opened: SavedConversation = {
    id: 'conv-1',
    sessionId: 'old',
    title: 'Aid',
    updatedAt: 1,
    messages: [{ role: 'user', text: 'Aid to Kenya', turn: 1, harnessTurn: 1 }],
    widgets: [],
    turnCount: 1,
    pinnedIds: [],
    removedIds: [],
    layout: {},
};

test('a save that changed any of the session writes all of it, and none of the marks', () => {
    // Another tab left the lost session, began a new one, and noted a card.
    const stored: SavedConversation = {
        ...opened,
        sessionId: 'new',
        messages: opened.messages.map((message) => ({ ...message, inherited: true as const })),
        localIds: ['card-1'],
        notes: { 'card-1': 'Mine' },
    };
    const sent: SavedConversation = {
        ...opened,
        messages: [...opened.messages, { role: 'bot', text: 'Here.' }],
    };
    const merged = withChanges(stored, sent, changesOf(opened, sent));

    assert.deepEqual(JSON.parse(JSON.stringify(merged)), {
        ...sent,
        notes: { 'card-1': 'Mine' },
    });
});

test('a map that goes from absent to empty is written, and back', () => {
    const empty = { ...opened, mine: {} };

    assert.deepEqual(withChanges(opened, empty, changesOf(opened, empty)).mine, {});
    assert.equal(withChanges(empty, opened, changesOf(empty, opened)).mine, undefined);
});

test('a list that repeats a part costs no more than the part', { timeout: 5_000 }, () => {
    const notes = Object.fromEntries(Array.from({ length: 2_000 }, (_, at) => [`k${at}`, 'n']));
    let reads = 0;
    const counted = new Proxy(notes, {
        ownKeys: (target) => {
            reads += 1;

            return Reflect.ownKeys(target);
        },
    });

    withChanges(
        { ...opened, notes },
        { ...opened, notes: counted },
        Array.from({ length: 1_000 }, () => ['notes', 'k1']),
    );
    assert.equal(reads, 1);
});

test('saves go one at a time, the latest of those waiting next, with what a failed one may have left', async () => {
    const sent: { save: ConversationSave; answer: (outcome: SaveOutcome) => void }[] = [];
    const settled = () => new Promise((resolve) => setImmediate(resolve));
    const save = createSaveQueue(
        { ...opened, notes: {} },
        (each) => new Promise((answer) => sent.push({ save: each, answer })),
    );
    const noted = (notes: Record<string, string>) => save({ ...opened, notes });
    const first = noted({ a: 'x' });

    await settled();

    const outcomes = [first, noted({ a: 'y' }), noted({})];

    await settled();
    assert.equal(sent.length, 1);

    // The first may have landed, so the value put back is sent.
    sent[0]!.answer('failed');
    await settled();
    assert.equal(sent.length, 2);
    assert.deepEqual([sent[1]!.save.notes, sent[1]!.save.changed], [{}, [['notes', 'a']]]);

    sent[1]!.answer('failed');
    await settled();
    void noted({});
    await settled();
    assert.deepEqual(sent[2]!.save.changed, [['notes', 'a']]);

    sent[2]!.answer('saved');
    await settled();
    void noted({});
    await settled();
    assert.deepEqual(sent[3]!.save.changed, []);
    assert.deepEqual(await Promise.all(outcomes), ['failed', 'failed', 'failed']);
});
