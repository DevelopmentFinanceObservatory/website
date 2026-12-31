import assert from 'node:assert/strict';
import test from 'node:test';

import { createShare, SharesError } from '../apisShares.ts';
import type { SavedConversation } from '../history.ts';
import { makeStudioShare } from '../makeStudioShare.ts';
import { studioShareBody } from '../sharePayload.ts';
import { storeFetches } from '../../test/contractBodies.ts';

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

const WIDGETS = [chart('c1', { ref: { component_id: 'cmp_a0000000', revision: 2 } }), chart('c2')];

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
        backend: { base: 'https://apis.example', ...storeFetches(fetcher), nameCaller: () => {} },
    };
};

/** A `frame_unavailable` problem body as dfo-apis answers it for `cause`. */
const frameUnavailable = (cause: string, retryable: boolean) =>
    Response.json(
        { code: 'frame_unavailable', retryable, cause: { code: cause } },
        { status: 404 },
    );

test('a snapshot whose frames expired is made again with every card stored', async () => {
    for (const kind of ['conversation', 'canvas'] as const) {
        const request = { saved, kind, mode: 'snapshot' as const };
        const share = studioShareBody(request);
        const { backend, bodies } = backendOf(frameUnavailable('expired', true));

        assert.ok(!('unslotted' in share));

        const created = await makeStudioShare(request, share, (body) => createShare(backend, body));

        assert.equal(created.id, 'Ab3dEf7h', kind);
        assert.equal(bodies.length, 2, kind);
        assert.deepEqual(bodies[0]?.cards, [{ component_id: 'cmp_a0000000', revision: 2 }]);
        assert.deepEqual(bodies[1]?.cards, [], kind);
        assert.deepEqual(bodies[1]?.payload.widgets, WIDGETS, kind);
    }
});

test('a share made again and refused for withdrawn data is not made a third time', async () => {
    const request = { saved, kind: 'conversation' as const, mode: 'snapshot' as const };
    const share = studioShareBody(request);
    const answers = [frameUnavailable('expired', true), frameUnavailable('revoked', false)];
    let creates = 0;

    assert.ok(!('unslotted' in share));
    await assert.rejects(
        makeStudioShare(request, share, (body) =>
            createShare(
                {
                    base: 'https://apis.example',
                    ...storeFetches(async () => answers[creates++]!),
                    nameCaller: () => {},
                },
                body,
            ),
        ),
        { code: 'version_withdrawn', causeCode: 'revoked' },
    );
    assert.equal(creates, 2);
});

test('a share refused for any reason but an expired frame is not made again', async () => {
    const refusals: [string, Response, string | undefined, string?][] = [
        ['revoked', frameUnavailable('revoked', false), 'revoked', 'version_withdrawn'],
        ['quarantined', frameUnavailable('quarantined', false), 'quarantined'],
        ['recipe_pending', frameUnavailable('recipe_pending', true), 'recipe_pending'],
        ['unknown', frameUnavailable('unknown', false), 'unknown'],
        [
            'allowance_exhausted',
            Response.json({ code: 'allowance_exhausted', retryable: true }, { status: 429 }),
            undefined,
            'allowance_exhausted',
        ],
    ];

    for (const [name, refusal, cause, code = 'frame_unavailable'] of refusals) {
        const request = { saved, kind: 'conversation' as const, mode: 'snapshot' as const };
        const share = studioShareBody(request);
        const { backend, bodies } = backendOf(refusal);

        assert.ok(!('unslotted' in share));

        const refused = await makeStudioShare(request, share, (body) =>
            createShare(backend, body),
        ).catch((error: unknown) => error);

        assert.ok(refused instanceof SharesError, name);
        assert.equal(refused.code, code, name);
        assert.equal(refused.causeCode, cause, name);
        assert.equal(bodies.length, 1, name);
    }
});
