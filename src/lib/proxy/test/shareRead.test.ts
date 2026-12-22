/**
 * The public reads of a share under `/api/v1/presentation/shares`: a stored
 * canvas, its slots and its history go out without the cards its owner took
 * off, and every other call is relayed as dfo-apis answers it.
 */
import '../../test/serverModules.ts';

import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { registerHooks } from 'node:module';
import type { AddressInfo } from 'node:net';
import test from 'node:test';

registerHooks({
    resolve(specifier, context, nextResolve) {
        return nextResolve(specifier === 'next/server' ? 'next/server.js' : specifier, context);
    },
});

const SHARE = {
    id: 'Ab3dEf7h',
    kind: 'canvas',
    mode: 'snapshot',
    title: 'Aid',
    slots: [
        { slot: 1, card: { component_id: 'cmp_a', revision: 1 }, data_url: 'https://a.test/1' },
        { slot: 2, card: { component_id: 'cmp_gone', revision: 1 }, data_url: 'https://a.test/2' },
    ],
    payload: {
        widgets: [
            { kind: 'chart', id: 'c1', turn: 1, slot: 0 },
            { kind: 'chart', id: 'gone', turn: 1, slot: 1 },
            { kind: 'key_number', id: 'gone-2', turn: 1, label: 'Taken off', value: '987' },
        ],
        removedIds: ['gone', 'gone-2'],
        titles: { gone: 'Taken off' },
    },
    created_at: '2026-10-28T10:00:00Z',
};
const entry = (slot: number, component_id: string) => ({
    slot,
    component_id,
    revision: 1,
    frame: { spec_id: 'spec_a', content_version: 'cv_1' },
    rendering: { type: 'chart' },
    first_served_at: '2026-10-28T10:00:00Z',
    retention: { pinned: true },
    fetchable: true,
});
const HISTORY = { id: 'Ab3dEf7h', served: [entry(2, 'cmp_gone'), entry(1, 'cmp_a')], next: null };

// What dfo-apis answers the share's own read and, for every other path, `below`.
let share: { status: number; body: unknown } = { status: 200, body: SHARE };
let below: { status: number; body: unknown } = { status: 200, body: { slot: 'served' } };
const asked: string[] = [];

const upstream = createServer((req, res) => {
    const own = req.url === '/api/presentation/shares/Ab3dEf7h';
    const { status, body } = own ? share : below;

    asked.push(`${req.method} ${req.url?.replace('/api/presentation/shares/Ab3dEf7h', '')}`);
    res.writeHead(status, {
        'content-type': 'application/json',
        'access-control-allow-origin': '*',
        ...(!own && { etag: '"stored"' }),
    }).end(JSON.stringify(body));
});

test.beforeEach(() => {
    share = { status: 200, body: SHARE };
    below = { status: 200, body: { slot: 'served' } };
    asked.length = 0;
});

upstream.listen(0, '127.0.0.1');
await once(upstream, 'listening');
test.after(() => {
    upstream.closeAllConnections();
    upstream.close();
});

process.env.SEARCH_API_BASE = `http://127.0.0.1:${(upstream.address() as AddressInfo).port}`;
process.env.CALLER_HMAC_KEY = 'test-key';
process.env.DFO_CALLER_PRINCIPAL = 'secret';
process.env.TRUSTED_PROXY_HOPS = '0';

const { accessDeps } = await import('../forward.ts');
const { countVerdict } = await import('../limitCounter.ts');
const { NextRequest } = await import('next/server.js');
const route = await import('../../../app/api/v1/presentation/shares/[[...path]]/route.ts');

accessDeps.admit = async () => ({
    refusedBy: null,
    verdicts: { minute: countVerdict(1, 60, 30) },
});

const call = (path: string[], method: 'GET' | 'HEAD' | 'DELETE' | 'OPTIONS' = 'GET') =>
    route[method === 'HEAD' ? 'GET' : method](
        new NextRequest(`https://site.test/api/v1/presentation/shares/${path.join('/')}`, {
            method,
        }),
        { params: Promise.resolve({ path }) },
    );

test('the read of a share gives the cards it shows, and nothing of a card taken off', async () => {
    const res = await call(['Ab3dEf7h']);
    const body = await res.json();

    assert.equal(res.status, 200);
    assert.doesNotMatch(JSON.stringify(body), /gone|Taken off|987/);
    assert.deepEqual(body.payload.widgets, [SHARE.payload.widgets[0]]);
    assert.deepEqual(body.slots, [SHARE.slots[0], { ...SHARE.slots[1], card: null }]);
    assert.deepEqual([body.id, body.title, body.created_at], [SHARE.id, 'Aid', SHARE.created_at]);

    const head = await call(['Ab3dEf7h'], 'HEAD');

    assert.deepEqual(
        [head.status, head.headers.get('content-length'), await head.text()],
        [200, null, ''],
    );
});

test('a slot whose card the canvas does not show answers as an empty one, and is not read', async () => {
    for (const path of [['2'], ['2', 'data'], ['02'], [' 2'], ['3']]) {
        asked.length = 0;
        // Slot 3 is one the share never had, which dfo-apis refuses itself.
        below = { status: 404, body: { code: 'not_found' } };

        const res = await call(['Ab3dEf7h', 'slots', ...path]);

        assert.deepEqual([res.status, (await res.json()).code], [404, 'not_found'], path.join('/'));
        assert.equal(res.headers.get('access-control-allow-origin'), '*');
        assert.deepEqual(asked, path[0] === '3' ? ['GET ', 'GET /slots/3'] : ['GET ']);
    }
});

test('a slot the canvas shows is relayed as sent, after one read of the share', async () => {
    for (const path of ['slots/1', 'slots/1/data']) {
        asked.length = 0;

        const res = await call(['Ab3dEf7h', ...path.split('/')]);

        assert.deepEqual(
            [res.status, await res.json(), res.headers.get('etag')],
            [200, { slot: 'served' }, '"stored"'],
        );
        assert.deepEqual(asked, ['GET ', `GET /${path}`]);
    }
});

test('a share with no canvas of its own keeps every slot and its whole history', async () => {
    for (const changes of [
        { kind: 'conversation' },
        // The SDK's, which holds no payload.
        { payload: null },
    ]) {
        share = { status: 200, body: { ...SHARE, ...changes } };
        assert.equal((await call(['Ab3dEf7h', 'slots', '2'])).status, 200);
        below = { status: 200, body: HISTORY };
        assert.deepEqual(await (await call(['Ab3dEf7h', 'history'])).json(), HISTORY);
        below = { status: 200, body: {} };
    }
});

test("a history shows a removed card's slot as empty, and keeps what a replacement emptied", async () => {
    below = { status: 200, body: HISTORY };

    const empty = {
        slot: 2,
        component_id: null,
        revision: null,
        frame: null,
        rendering: null,
        first_served_at: '2026-10-28T10:00:00Z',
        retention: null,
        fetchable: false,
    };

    assert.deepEqual(await (await call(['Ab3dEf7h', 'history'])).json(), {
        ...HISTORY,
        served: [empty, HISTORY.served[1]],
    });
    assert.deepEqual(asked, ['GET ', 'GET /history']);

    // Slot 1's card still shows on the page, though a replacement emptied it.
    share.body = { ...SHARE, slots: SHARE.slots.map((slot) => ({ ...slot, card: null })) };
    assert.deepEqual((await (await call(['Ab3dEf7h', 'history'])).json()).served, [
        empty,
        HISTORY.served[1],
    ]);
});

test('a failed read of the share answers in place of the slot and the history', async () => {
    for (const [status, body, expected] of [
        [404, { code: 'not_found' }, [404, 'not_found']],
        [503, { code: 'service_unavailable' }, [503, 'service_unavailable']],
        // A body that is no share.
        [200, { payload: SHARE.payload }, [502, 'transient_unavailable']],
    ] as const) {
        share = { status, body };

        for (const path of [['slots', '1'], ['slots', '1', 'data'], ['history'], []]) {
            asked.length = 0;

            const res = await call(['Ab3dEf7h', ...path]);

            assert.deepEqual([res.status, (await res.json()).code], expected, path.join('/'));
            assert.deepEqual(asked, ['GET ']);
        }
    }
});

test('a write and a preflight read no share', async () => {
    await call(['Ab3dEf7h', 'slots', '2'], 'OPTIONS');
    await call(['Ab3dEf7h'], 'DELETE');
    assert.deepEqual(asked, ['OPTIONS /slots/2', 'DELETE ']);
});
