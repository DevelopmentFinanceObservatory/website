/**
 * `sharePrune.ts`: what each share kind keeps of a saved conversation. No
 * kind keeps the owner's harness conversation id.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { rowsFromOrder, rowsFromRects } from '../../../components/organisms/Studio/canvas/rows.ts';
import { savedCanvasWidgetsOf } from '../canvas.ts';
import { openedSave } from '../fork.ts';
import type { SavedConversation } from '../history.ts';
import { pruneForShare, shareForViewer, type ShareKind } from '../sharePrune.ts';

const saved: SavedConversation = {
    id: 'conv-1',
    sessionId: 'harness-session-1',
    componentRefs: [{ component_id: 'private-card', revision: 3 }],
    title: 'Aid to Kenya',
    updatedAt: 1,
    messages: [
        { role: 'user', text: 'How much aid did Kenya get?' },
        { role: 'bot', text: 'About 3 billion dollars.' },
    ],
    widgets: [],
    activity: [],
    turnCount: 3,
    pinnedIds: [],
    removedIds: [],
    layout: {},
    textCards: [{ kind: 'text', id: 'note-1', title: 'Note', body: 'Body' }],
};

const kinds: ShareKind[] = ['conversation', 'canvas', 'card', 'search'];

const keyNumber = (id: string, turn: number, extra = {}) => ({
    kind: 'key_number' as const,
    id,
    label: `Label of ${id}`,
    value: `value of ${id}`,
    turn,
    ...extra,
});

for (const kind of kinds) {
    test(`pruneForShare: a ${kind} share clears the session and its owned refs`, () => {
        const shared = pruneForShare(saved, kind, 'note-1');

        assert.equal(shared.sessionId, null);
        assert.deepEqual(shared.componentRefs, []);
    });

    test(`pruneForShare: a ${kind} share keeps no field outside SavedConversation, nor the owner's save order`, () => {
        const sent = {
            ...saved,
            padding: 'x'.repeat(1024),
            saveWriter: 'writer_owner',
            saveSeq: 7,
        } as SavedConversation;
        const shared = pruneForShare(sent, kind, 'note-1');

        assert.equal('padding' in shared, false);
        assert.equal('saveWriter' in shared, false);
        assert.equal('saveSeq' in shared, false);
    });
}

test('pruneForShare: a conversation share keeps the chat and the canvas', () => {
    const shareMarks = [{ messageIndex: 1, shareId: 'Other123', at: 1 }];

    assert.deepEqual(pruneForShare({ ...saved, shareMarks }, 'conversation'), {
        ...saved,
        sessionId: null,
        componentRefs: [],
    });
});

test("pruneForShare: the owner's saved conversation is left untouched", () => {
    pruneForShare(saved, 'conversation');

    assert.equal(saved.sessionId, 'harness-session-1');
    assert.deepEqual(saved.componentRefs, [{ component_id: 'private-card', revision: 3 }]);
});

test('pruneForShare: a canvas share drops the transcript', () => {
    const pruned = pruneForShare(saved, 'canvas');

    assert.deepEqual(pruned.messages, []);
    assert.deepEqual(pruned.textCards, saved.textCards);
});

test('pruneForShare: a card share keeps only that card', () => {
    const pruned = pruneForShare(saved, 'card', 'note-1');

    assert.deepEqual(pruned.textCards, saved.textCards);
    assert.deepEqual(pruned.messages, []);
    assert.equal(pruned.turnCount, 1);
});

test('pruneForShare: a whole share keeps the rows, pads, marks, pitches and rows shown, a card share only its own', () => {
    const board: SavedConversation = {
        ...saved,
        widgets: [keyNumber('cmp_rank', 1), keyNumber('cmp_table', 1)],
        layout: {
            'note-1': { col: 0, row: 0, w: 14, h: 4 },
            cmp_rank: { col: 15, row: 0, w: 22, h: 12 },
            cmp_table: { col: 0, row: 13, w: 22, h: 12 },
        },
        order: [[['note-1'], ['cmp_rank']], [['cmp_table']]],
        pitches: { cmp_rank: 1.2 },
        shownRows: { cmp_table: 8 },
        pads: { 'note-1': 2 },
        mine: { 'note-1': 'moved', cmp_rank: 'sized' },
    };

    for (const kind of ['conversation', 'canvas'] as const) {
        const pruned = pruneForShare(board, kind);

        assert.deepEqual(pruned.order, board.order);
        assert.deepEqual(pruned.pitches, board.pitches);
        assert.deepEqual(pruned.shownRows, board.shownRows);
        assert.deepEqual(pruned.pads, board.pads);
        assert.deepEqual(pruned.mine, board.mine);
    }

    const ranking = pruneForShare(board, 'card', 'cmp_rank');

    assert.deepEqual(ranking.order, [[['cmp_rank']]]);
    assert.deepEqual(ranking.pitches, { cmp_rank: 1.2 });
    assert.deepEqual(ranking.pads, {});
    assert.deepEqual(ranking.mine, { cmp_rank: 'sized' });
    assert.deepEqual(ranking.shownRows, {});

    const table = pruneForShare(board, 'card', 'cmp_table');

    assert.deepEqual(table.shownRows, { cmp_table: 8 });
    assert.deepEqual(table.pitches, {});

    const note = pruneForShare(board, 'card', 'note-1');

    assert.deepEqual(note.order, [[['note-1']]]);
    assert.deepEqual(note.pitches, {});
    assert.deepEqual(note.pads, { 'note-1': 2 });
    assert.equal('order' in pruneForShare(saved, 'card', 'note-1'), false);
    assert.equal('pads' in pruneForShare(saved, 'card', 'note-1'), false);
    assert.equal('mine' in pruneForShare(saved, 'card', 'note-1'), false);
});

test('pruneForShare: canvas and card shares store each card with its component revision', () => {
    const card = (id: string, revision: number) => ({
        kind: 'key_number' as const,
        id,
        label: 'Malaria grants',
        value: '441.9',
        ref: { component_id: id, revision },
        data: { columns: [{ key: 'value', label: 'Value' }], rows: [[441.9]] },
        turn: 2,
    });
    const withCards: SavedConversation = {
        ...saved,
        widgets: [card('cmp_a', 3), card('cmp_b', 1)],
    };

    assert.deepEqual(
        pruneForShare(withCards, 'canvas').widgets.map(
            (widget) => widget.kind !== 'text' && widget.ref,
        ),
        [
            { component_id: 'cmp_a', revision: 3 },
            { component_id: 'cmp_b', revision: 1 },
        ],
    );
    assert.deepEqual(
        pruneForShare(withCards, 'card', 'cmp_b').widgets.map(
            (widget) => widget.kind !== 'text' && widget.ref,
        ),
        [{ component_id: 'cmp_b', revision: 1 }],
    );
});

// A canvas of four cards and two notes, one of each taken off by its owner.
const REMOVED = ['cmp_gone', 'note-gone'];
const perCard = <T>(value: (id: string) => T): Record<string, T> =>
    Object.fromEntries(
        ['cmp_old', 'cmp_grace', 'cmp_new', 'note-1', ...REMOVED].map((id) => [id, value(id)]),
    );
const board: SavedConversation = {
    ...saved,
    widgets: [
        keyNumber('cmp_old', 1),
        keyNumber('cmp_grace', 1),
        keyNumber('cmp_new', 2, { replaced: ['cmp_gone'], before: { Year: 'Taken off' } }),
        keyNumber('cmp_gone', 3),
    ],
    textCards: [
        { kind: 'text', id: 'note-gone', title: 'Off', body: 'Taken off' },
        { kind: 'text', id: 'note-1', title: 'Note', body: 'Body' },
    ],
    pinnedIds: ['cmp_old', 'cmp_new', 'cmp_gone'],
    layout: perCard(() => ({ col: 0, row: 0, w: 14, h: 4 })),
    order: [[['cmp_gone']], [['cmp_new', 'cmp_gone'], ['cmp_old']], [['note-gone'], ['note-1']]],
    pads: perCard(() => 1),
    mine: perCard(() => 'moved' as const),
    titles: perCard((id) => `Title of ${id}`),
    notes: perCard((id) => `Note on ${id}`),
    views: perCard(() => 'chart-table' as const),
    ratios: perCard(() => 2),
    pitches: perCard(() => 2),
    shownRows: perCard(() => 2),
    shareMarks: [{ messageIndex: 1, shareId: 'Other123', at: 1 }],
};

for (const [label, state, shown] of [
    [
        // The grace card shows for the turn of the card taken off.
        'an old save with no manifest',
        { removedIds: REMOVED, graceIds: ['cmp_grace', 'cmp_gone'], graceTurn: 3 },
        ['cmp_old', 'cmp_grace', 'cmp_new', 'note-1'],
    ],
    [
        'a save with a manifest',
        {
            canvas: {
                compositionId: 'cmpn_1',
                revision: 4,
                ids: ['cmp_old', 'cmp_new', 'cmp_gone'],
                pinned: ['cmp_old'],
            },
            removedIds: ['note-gone'],
            owedRemovals: [{ id: 'cmp_gone', revision: 1 }],
        },
        ['cmp_old', 'cmp_new', 'note-1'],
    ],
    [
        // `removedIds` lists a card the manifest holds again.
        'a canvas whose agent drew a removed card again',
        {
            canvas: {
                compositionId: 'cmpn_1',
                revision: 5,
                ids: ['cmp_grace', 'cmp_new'],
                pinned: [],
            },
            removedIds: ['cmp_grace', ...REMOVED],
            owedRemovals: [],
        },
        ['cmp_grace', 'cmp_new', 'note-1'],
    ],
] as const) {
    test(`pruneForShare: a canvas share of ${label} holds the cards it shows and no other`, () => {
        const before = { ...board, ...state } as unknown as SavedConversation;
        const pruned = pruneForShare(before, 'canvas');
        const ids = (of: SavedConversation) => savedCanvasWidgetsOf(of).map(({ id }) => id);

        assert.deepEqual(ids(before), shown);
        assert.deepEqual(ids(pruned), shown);
        // As a viewer who continues the session opens it.
        assert.deepEqual(ids(openedSave(pruned)), shown);

        const stored = JSON.stringify(pruned);

        for (const gone of [...REMOVED, 'Taken off', 'Other123']) {
            assert.equal(stored.includes(gone), false, gone);
        }

        for (const key of ['titles', 'notes', 'views', 'layout', 'pads', 'mine'] as const) {
            assert.deepEqual(new Set(Object.keys(pruned[key]!)), new Set(shown), key);
        }
    });

    for (const kind of ['canvas', 'card'] as const) {
        test(`shareForViewer: a stored ${kind} share of ${label} gives the cards its page shows and nothing of another`, () => {
            // As a share made before the cut holds it, with the slots of the
            // first cards and one more for a card taken off.
            const slotOf: Record<string, number> = { cmp_new: 0, cmp_gone: 1 };
            // A card share's page draws a slotted card only where it is first.
            const drawn = shown.filter((id) => kind === 'canvas' || id !== 'cmp_new');
            const payload = {
                ...board,
                ...state,
                sessionId: null,
                widgets: board.widgets.map((widget) => ({ ...widget, slot: slotOf[widget.id] })),
            } as unknown as SavedConversation;
            const slots = [
                { slot: 1, card: { component_id: 'cmp_new', revision: 1 } },
                { slot: 2, card: { component_id: 'cmp_gone', revision: 1 } },
            ];
            const share = JSON.parse(JSON.stringify({ id: 'Ab3dEf7h', kind, payload, slots })) as {
                id: string;
                kind: string;
                payload: SavedConversation;
                slots: typeof slots;
            };
            const viewed = shareForViewer(share);
            const text = JSON.stringify(viewed);
            const ids = savedCanvasWidgetsOf(viewed.payload).map(({ id }) => id);

            assert.deepEqual(ids, drawn);
            assert.deepEqual(
                savedCanvasWidgetsOf(share.payload).map(({ id }) => id),
                shown,
            );

            for (const gone of [...REMOVED, 'Taken off', 'Other123']) {
                assert.equal(text.includes(gone), false, gone);
            }

            assert.deepEqual(viewed.slots, [
                kind === 'canvas' ? slots[0] : { slot: 1, card: null },
                { slot: 2, card: null },
            ]);
            assert.deepEqual(
                rowsFromOrder(ids, viewed.payload.order!, viewed.payload.layout),
                rowsFromOrder(ids, share.payload.order!, share.payload.layout),
            );
            assert.equal(JSON.stringify(shareForViewer(viewed)), text);
        });
    }
}

test('pruneForShare: a canvas share keeps the rows of its cards, less the ones taken off', () => {
    const pruned = pruneForShare({ ...board, removedIds: REMOVED }, 'canvas');

    assert.deepEqual(pruned.order, [[['cmp_new'], ['cmp_old']], [['note-1']]]);

    const ids = savedCanvasWidgetsOf(pruned).map(({ id }) => id);

    assert.deepEqual(
        rowsFromOrder(ids, pruned.order!, pruned.layout),
        rowsFromOrder(ids, board.order!, board.layout),
    );
});

const slots = [{ slot: 1, card: { component_id: 'cmp_a', revision: 1 } }];

test('shareForViewer: a share whose payload lists no canvas passes through', () => {
    const { shareMarks, ...unmarked } = board;

    for (const share of [
        // Its transcript shows every card.
        { kind: 'conversation', payload: { ...unmarked, removedIds: REMOVED }, slots },
        { kind: 'search', payload: { query: 'child mortality' }, slots: [] },
        // The SDK's, whose author put every slot there.
        { kind: 'canvas', payload: null, slots },
        { kind: 'card', payload: { widgets: [] }, slots },
        { kind: 'card', payload: null, slots: [...slots, { ...slots[0], slot: 2 }] },
    ]) {
        assert.equal(shareForViewer(share), share, share.kind);

        // An older share can name its owner's other links.
        const marked = { ...share, payload: { ...share.payload, shareMarks } };

        assert.deepEqual(shareForViewer(marked).payload, share.payload ?? {}, share.kind);
    }
});

test('shareForViewer: a canvas whose every card was taken off leaves no slot to draw', () => {
    const { payload, slots: left } = shareForViewer({
        kind: 'canvas',
        payload: { widgets: [{ ...keyNumber('c1', 1), slot: 0 }], removedIds: ['c1'] },
        slots,
    });

    assert.deepEqual((payload as unknown as SavedConversation).widgets, []);
    assert.deepEqual(left, [{ slot: 1, card: null }]);
});

test('a hidden card under the id of a shown one is neither stored nor read', () => {
    const doubled = {
        ...saved,
        widgets: [keyNumber('c1', 1, { value: 'old' }), keyNumber('c1', 2)],
    };
    const values = (of: unknown) =>
        (of as SavedConversation).widgets.map((card) => card.kind === 'key_number' && card.value);

    for (const kept of [
        pruneForShare(doubled, 'canvas'),
        pruneForShare(doubled, 'card', 'c1'),
        shareForViewer({ kind: 'canvas', payload: doubled, slots: [] }).payload,
    ]) {
        assert.deepEqual(values(kept), ['value of c1']);
    }
});

test('pruneForShare: a body with no canvas fields, or malformed ones, still gives its one card', () => {
    const widgets = [keyNumber('c1', 1), null, keyNumber('c2', 2)];
    const junk = { pinnedIds: 'c1', textCards: {}, removedIds: 5, canvas: { ids: 5 } };

    for (const fields of [{}, junk]) {
        const body = { id: 'conv', widgets, ...fields } as unknown as SavedConversation;

        assert.deepEqual(
            pruneForShare(body, 'card', 'c1').widgets.map(({ id }) => id),
            ['c1'],
        );
        assert.deepEqual(
            pruneForShare(body, 'canvas').widgets.map(({ id }) => id),
            ['c2'],
        );
    }
});

test('shareForViewer: a payload whose cards are all malformed gives none of them', () => {
    for (const list of ['widgets', 'textCards']) {
        const { payload } = shareForViewer({
            kind: 'canvas',
            payload: {
                [list]: [{ kind: 'chart', title: 'Taken off' }],
                titles: { gone: 'Taken off' },
                removedIds: ['gone'],
            },
            slots: [],
        });

        assert.doesNotMatch(JSON.stringify(payload), /gone|Taken off/, list);
    }
});

test('shareForViewer: a card share of several cards gives the ones its page draws', () => {
    const three = [1, 2, 3].map((slot) => ({
        slot,
        card: slot === 1 ? null : { component_id: `cmp_${slot}`, revision: 1 },
    }));
    const filled = ({ slots: left }: { slots: readonly { slot: number; card: unknown }[] }) =>
        left.filter(({ card }) => card !== null).map(({ slot }) => slot);

    const share = shareForViewer({
        kind: 'card',
        payload: {
            widgets: [
                { ...keyNumber('c2', 1), slot: 1 },
                { ...keyNumber('c3', 1), slot: 2 },
                // Stored with its values, so the page draws it as it is.
                keyNumber('kept', 1),
            ],
        },
        slots: three,
    });

    assert.deepEqual(filled(share), [2]);
    assert.deepEqual(
        (share.payload as unknown as SavedConversation).widgets.map(({ id }) => id),
        ['c2', 'kept'],
    );
});

test('shareForViewer: malformed fields read as a canvas without them', () => {
    const card = keyNumber('c1', 1);

    for (const field of [
        'pinnedIds',
        'removedIds',
        'graceIds',
        'graceTurn',
        'textCards',
        'canvas',
        'localIds',
        'owedRemovals',
        'layout',
        'order',
        'pads',
        'mine',
        'titles',
        'notes',
        'views',
        'ratios',
        'pitches',
        'shownRows',
    ]) {
        for (const value of [null, 7, 'text', [null], [[null, 'c1', ['c1']]], { c1: null }]) {
            const { payload } = shareForViewer({
                kind: 'canvas',
                payload: { widgets: [null, 'x', { id: 4 }, card], [field]: value },
                slots: [],
            });

            assert.deepEqual(
                (payload as unknown as SavedConversation).widgets,
                [card],
                `${field} ${JSON.stringify(value)}`,
            );
        }
    }
});

test('shareForViewer: a board saved as free rects keeps its rows', () => {
    const layout = {
        cmp_old: { col: 0, row: 0, w: 14, h: 4 },
        cmp_gone: { col: 15, row: 0, w: 14, h: 9 },
        cmp_new: { col: 0, row: 10, w: 14, h: 4 },
    };
    const payload = { ...board, order: undefined, removedIds: REMOVED, layout };
    const cards = savedCanvasWidgetsOf(payload)
        .filter(({ id }) => id in layout)
        .map(({ id }) => ({ id, small: false }));
    const viewed = shareForViewer({ kind: 'canvas', payload, slots: [] }).payload;

    assert.deepEqual(rowsFromRects(cards, viewed.layout), rowsFromRects(cards, layout));
});
