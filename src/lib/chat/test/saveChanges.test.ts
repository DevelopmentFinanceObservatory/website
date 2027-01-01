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

// The stored copy after a save of `next` by a page that opened `base`.
const after = (stored: SavedConversation, base: SavedConversation, next: SavedConversation) => {
    const { saved, behind } = withChanges(
        stored,
        { ...next, sessionSave: base.sessionSave },
        changesOf(base, { ...next, sessionSave: base.sessionSave }),
    );

    return { saved: JSON.parse(JSON.stringify(saved)) as SavedConversation, behind };
};

// A page's save number `saveSeq`.
const by = (saveWriter: string, saveSeq: number) => ({ saveWriter, saveSeq });
const turns = (turnCount: number) => ({
    turnCount,
    messages: Array.from({ length: turnCount }, (_, at) => ({
        role: 'user' as const,
        text: `Question ${at + 1}`,
        turn: at + 1,
    })),
});

test('a page writes the session part over the one it opened or wrote, and no newer one', () => {
    const base = { ...opened, ...by('first', 3), sessionSave: ['first', 3] as [string, number] };
    const answered = after(base, base, { ...base, ...turns(2), ...by('ours', 1) });

    assert.equal(answered.behind, false);
    assert.deepEqual([answered.saved.turnCount, answered.saved.sessionSave], [2, ['ours', 1]]);

    // Its next save counts a refunded turn out, and the answer to the last may not have arrived.
    const refunded = after(answered.saved, base, { ...base, sessionId: null, ...by('ours', 2) });

    assert.deepEqual([refunded.behind, refunded.saved.sessionId], [false, null]);

    // The other tab left the lost session, began a new one of four turns, and noted a card.
    const theirs = after(base, base, {
        ...base,
        ...turns(4),
        ...by('theirs', 1),
        sessionId: 'new',
        notes: { 'card-1': 'Mine' },
        withheld: { turns: [2], askedFrom: { '/a': 3 } },
    }).saved;

    for (const change of [
        { canvas: { compositionId: 'c', revision: 2, ids: [] } as never, titles: { a: 'Aid' } },
        { titles: { a: 'Aid' }, withheld: { turns: [1], askedFrom: { '/b': 2 } } },
        { ...turns(2), titles: { a: 'Aid' } },
    ]) {
        const { saved, behind } = after(theirs, base, { ...base, ...change, ...by('ours', 1) });

        assert.equal(behind, !('withheld' in change));
        assert.deepEqual(saved, {
            ...theirs,
            ...by('ours', 1),
            titles: { a: 'Aid' },
            ...('withheld' in change && {
                withheld: { turns: [2, 1], askedFrom: { '/a': 3, '/b': 2 } },
            }),
        });
    }
});

test('links shared from two pages of a conversation are both kept', () => {
    const link = (shareId: string) => ({ messageIndex: 1, shareId, at: 1 });
    const base = { ...opened, shareMarks: [link('First001')] };
    const shared = (shareId: string) => ({
        ...base,
        shareMarks: [...base.shareMarks, link(shareId)],
    });
    const theirs = after(base, base, shared('Theirs01')).saved;

    assert.deepEqual(
        after(theirs, base, shared('Ours0001')).saved.shareMarks?.map(({ shareId }) => shareId),
        ['First001', 'Theirs01', 'Ours0001'],
    );
});

test('a map that goes from absent to empty is written, and back', () => {
    const empty = { ...opened, mine: {} };

    assert.deepEqual(withChanges(opened, empty, changesOf(opened, empty)).saved.mine, {});
    assert.equal(withChanges(empty, opened, changesOf(empty, opened)).saved.mine, undefined);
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
    const { save } = createSaveQueue(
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

test('a page behind another says so with every save until it opens the newer document, with its own marks', async () => {
    const answers: SaveOutcome[] = ['behind', 'behind'];
    const sent: ConversationSave[] = [];
    const { save, over } = createSaveQueue(
        { ...opened, sessionSave: ['first', 1] },
        async (each) => {
            sent.push(each);

            return answers[sent.length - 1]!;
        },
    );
    const page = { ...opened, ...turns(2), ...by('ours', 1) };

    await save(page);
    await save(page);
    assert.deepEqual(
        sent.map((each) => [each.sessionSave, each.changed]),
        [
            [['first', 1], [['session']]],
            [['first', 1], [['session']]],
        ],
    );

    const newer: SavedConversation = { ...opened, ...turns(4), sessionSave: ['theirs', 1] };
    const { turnCount, notes } = over(newer, { ...page, notes: { a: 'Late' } });

    assert.deepEqual([turnCount, notes], [4, { a: 'Late' }]);
});
