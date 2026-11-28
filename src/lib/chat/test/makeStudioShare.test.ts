import assert from 'node:assert/strict';
import test from 'node:test';

import { createShare, SharesError } from '../apisShares.ts';
import type { SavedConversation } from '../history.ts';
import { makeStudioShare } from '../makeStudioShare.ts';
import { studioShareBody } from '../sharePayload.ts';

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

const WIDGETS = [chart('c1', { ref: { component_id: 'cmp_a', revision: 2 } }), chart('c2')];

const saved = {
    id: 'conv-1',
    sessionId: null,
    componentRefs: [],
    title: 'Aid to Kenya',
    updatedAt: 1,
    messages: [{ role: 'user', text: 'aid' }],
    widgets: WIDGETS,
    activity: [],
    turnCount: 1,
    pinnedIds: [],
    removedIds: [],
    layout: {},
    textCards: [],
} as unknown as SavedConversation;

/** A dfo-apis that refuses a create holding cards with `refusal` and makes
 *  one holding none. */
const backendOf = (refusal: Response) => {
    const bodies: { cards: unknown[]; payload: { widgets: unknown[] } }[] = [];
    const fetcher: typeof fetch = async (_input, init) => {
        const body = JSON.parse(String(init?.body));

        bodies.push(body);

        return body.cards.length
            ? refusal.clone()
            : Response.json({ id: 'Ab3dEf7h', write_token: body.write_token }, { status: 201 });
    };

    return {
        bodies,
        backend: { base: 'https://apis.example', fetch: fetcher, nameCaller: () => {} },
    };
};

test('a snapshot whose frames cannot be pinned is made again with every card stored', async () => {
    for (const kind of ['conversation', 'canvas'] as const) {
        const request = { saved, kind, mode: 'snapshot' as const };
        const share = studioShareBody(request);
        const { backend, bodies } = backendOf(
            Response.json({ code: 'frame_unavailable', retryable: false }, { status: 404 }),
        );

        assert.ok(!('unslotted' in share));

        const created = await makeStudioShare(request, share, (body) => createShare(backend, body));

        assert.equal(created.id, 'Ab3dEf7h', kind);
        assert.equal(bodies.length, 2, kind);
        assert.deepEqual(bodies[0]?.cards, [{ component_id: 'cmp_a', revision: 2 }]);
        assert.deepEqual(bodies[1]?.cards, [], kind);
        assert.deepEqual(bodies[1]?.payload.widgets, WIDGETS, kind);
    }
});

test('a share refused for another reason, or for a frame still being made, is not made again', async () => {
    for (const [code, status] of [
        ['allowance_exhausted', 429],
        ['frame_unavailable', 404],
    ] as const) {
        const request = { saved, kind: 'conversation' as const, mode: 'snapshot' as const };
        const share = studioShareBody(request);
        const { backend, bodies } = backendOf(Response.json({ code, retryable: true }, { status }));

        assert.ok(!('unslotted' in share));

        const refused = await makeStudioShare(request, share, (body) =>
            createShare(backend, body),
        ).catch((error: unknown) => error);

        assert.ok(refused instanceof SharesError, code);
        assert.equal(refused.code, code);
        assert.equal(bodies.length, 1, code);
    }
});
