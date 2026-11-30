import assert from 'node:assert/strict';
import test from 'node:test';

import type { SavedConversation } from '../history.ts';
import { LIVE_CARD_TITLE, slotCanvas, studioShareBody } from '../sharePayload.ts';

const FRAME = { spec_id: 'spec_aid', content_version: 'cv_1' };

const chart = (id: string, extra: Record<string, unknown> = {}) => ({
    kind: 'chart',
    id,
    turn: 1,
    chartType: 'line',
    title: `Chart ${id}`,
    categories: ['2024'],
    series: [{ label: 'Kenya', values: [1] }],
    ...extra,
});

const ACTIVITY = [{ id: 'a1', turn: 1, kind: 'tool', label: 'Read the data' }];

const saved = (widgets: unknown[]): SavedConversation =>
    ({
        id: 'conv-1',
        sessionId: 'harness-session',
        componentRefs: [{ component_id: 'cmp_private', revision: 1 }],
        title: 'Aid to Kenya',
        updatedAt: 1,
        messages: [{ role: 'user', text: 'aid' }],
        widgets,
        activity: ACTIVITY,
        turnCount: 1,
        pinnedIds: [],
        removedIds: [],
        layout: {},
        textCards: [],
    }) as unknown as SavedConversation;

test('a live canvas sends a slot per shown data card and holds every data card', () => {
    const body = studioShareBody({
        saved: saved([
            chart('c1', { ref: { component_id: 'cmp_a', revision: 2 }, frame: FRAME }),
            chart('c2', { ref: { component_id: 'cmp_b', revision: 1 } }),
        ]),
        kind: 'canvas',
        mode: 'live',
    });

    assert.ok(!('unslotted' in body));
    assert.equal(body.latest, true);
    assert.deepEqual(body.cards, [
        { component_id: 'cmp_a', revision: 2 },
        { component_id: 'cmp_b', revision: 1 },
    ]);
    assert.deepEqual(body.payload['widgets'], [
        { kind: 'chart', id: 'c1', turn: 1, chartType: 'line', horizontal: undefined, slot: 0 },
        { kind: 'chart', id: 'c2', turn: 1, chartType: 'line', horizontal: undefined, slot: 1 },
    ]);
    // The canvas share carries no transcript and no owner session.
    assert.deepEqual(body.payload['messages'], []);
    assert.equal(body.payload['sessionId'], null);
    assert.deepEqual(body.payload['componentRefs'], []);
});

test('a share of a save whose baseline predates manifest pins slots the pinned card it showed', () => {
    // The manifest held only the latest turn's card; the page showed the
    // pinned card of turn 1 beside it by the turn rule.
    const old = {
        ...saved([
            chart('c1', { ref: { component_id: 'cmp_a', revision: 1 } }),
            chart('c2', { turn: 2, ref: { component_id: 'cmp_b', revision: 1 } }),
        ]),
        pinnedIds: ['c1'],
        canvas: { compositionId: 'cps_1', revision: 3, ids: ['c2'] },
    };

    const slotted = slotCanvas(old, 'live');

    assert.ok('widgets' in slotted);
    assert.deepEqual(
        Object.fromEntries(
            slotted.widgets.map((widget) => {
                const { id, slot } = widget as { id: string; slot?: number };

                return [id, slot];
            }),
        ),
        { c1: 0, c2: 1 },
    );
});

test('a live share is refused with the shown data cards that have no ref', () => {
    const canvas = saved([
        chart('c1', { ref: { component_id: 'cmp_a', revision: 2 } }),
        chart('c2'),
    ]);

    assert.deepEqual(studioShareBody({ saved: canvas, kind: 'canvas', mode: 'live' }), {
        unslotted: ['c2'],
    });
});

test('a snapshot keeps a card with no ref as stored, with its numbers', () => {
    const stored = chart('c2');
    const body = studioShareBody({
        saved: saved([chart('c1', { ref: { component_id: 'cmp_a', revision: 2 } }), stored]),
        kind: 'canvas',
        mode: 'snapshot',
    });

    assert.ok(!('unslotted' in body));
    assert.equal(body.latest, false);
    assert.deepEqual(body.cards, [{ component_id: 'cmp_a', revision: 2 }]);
    assert.deepEqual((body.payload['widgets'] as unknown[])[1], stored);
});

test('a conversation slots its data cards as a snapshot canvas does and keeps its prose', () => {
    const stored = chart('c2');
    const widgets = [chart('c1', { ref: { component_id: 'cmp_a', revision: 2 } }), stored];
    const body = studioShareBody({ saved: saved(widgets), kind: 'conversation', mode: 'snapshot' });
    const canvas = studioShareBody({ saved: saved(widgets), kind: 'canvas', mode: 'snapshot' });

    assert.ok(!('unslotted' in body) && !('unslotted' in canvas));
    assert.equal(body.title, 'Aid to Kenya');
    assert.deepEqual(body.cards, canvas.cards);
    assert.deepEqual(body.cards, [{ component_id: 'cmp_a', revision: 2 }]);
    // The card with no ref stays stored, as on a snapshot canvas.
    assert.deepEqual(body.payload['widgets'], canvas.payload['widgets']);
    assert.deepEqual((body.payload['widgets'] as unknown[])[1], stored);
    assert.deepEqual(body.payload['messages'], [{ role: 'user', text: 'aid' }]);
    assert.deepEqual(body.payload['activity'], ACTIVITY);
    assert.deepEqual(canvas.payload['activity'], []);
    assert.equal(body.payload['sessionId'], null);
    assert.deepEqual(body.payload['componentRefs'], []);
});

test('a new snapshot slots its first 24 shown cards and keeps the 25th; an export slots all', () => {
    const widgets = Array.from({ length: 25 }, (_card, index) =>
        chart(`c${index}`, { ref: { component_id: `cmp_${index}`, revision: 1 } }),
    );

    for (const kind of ['conversation', 'canvas'] as const) {
        const body = studioShareBody({ saved: saved(widgets), kind, mode: 'snapshot' });

        assert.ok(!('unslotted' in body));
        assert.equal(body.cards.length, 24, kind);
        assert.deepEqual(body.cards.at(-1), { component_id: 'cmp_23', revision: 1 });
        assert.equal((body.payload['widgets'] as { slot?: number }[])[23]?.slot, 23);
        assert.deepEqual((body.payload['widgets'] as unknown[])[24], widgets[24]);
    }

    // db/share-export.ts keeps every slot, so a re-run export matches the
    // share dfo-apis imported.
    const exported = slotCanvas(saved(widgets), 'snapshot');

    assert.ok('slots' in exported);
    assert.equal(exported.slots.length, 25);
});

test("a live card share's title is the sharer's own, never the card's", () => {
    const body = studioShareBody({
        saved: saved([chart('c1', { ref: { component_id: 'cmp_a', revision: 2 } })]),
        kind: 'card',
        mode: 'live',
        cardId: 'c1',
    });

    assert.ok(!('unslotted' in body));
    assert.equal(body.title, LIVE_CARD_TITLE);
    assert.deepEqual(body.cards, [{ component_id: 'cmp_a', revision: 2 }]);
});
