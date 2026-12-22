/**
 * The component switches on the share store: V2_COMPONENT_SHARE_WRITES_ENABLED
 * gates making a page, and an owner's writes to a page they have follow
 * V2_COMPONENTS_ENABLED.
 */
import './serverModules.ts';

import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { registerHooks } from 'node:module';
import test from 'node:test';
import {
    CACHE,
    COMPONENT_BASE,
    componentJson,
    datasetRef,
    problemReply,
} from './contractBodies.ts';

const PAGE = 'comp_00000000000000000000000001';
const APIS = 'http://apis.test';

const stubs = new Map([
    ['next/cache', 'export const revalidateTag = () => {};'],
    ['next/headers', 'export const headers = async () => new Headers();'],
    // A share the store keeps no write token for.
    [
        '@/lib/db',
        `const none = { from: () => none, where: () => none, limit: () => none, then: (done) => done([]) };
        export const db = { select: () => none };`,
    ],
]);

registerHooks({
    resolve(specifier, context, nextResolve) {
        const stub = stubs.get(specifier);

        return stub
            ? { url: `data:text/javascript,${encodeURIComponent(stub)}`, shortCircuit: true }
            : nextResolve(specifier, context);
    },
});

process.env.SEARCH_API_BASE = APIS;
process.env.DFO_TOKEN_ISSUER = 'https://site.test';
process.env.DFO_TOKEN_SIGNING_KEY = JSON.stringify({
    ...generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ format: 'jwk' }),
    kid: 'website-test',
});
process.env.V2_VISITOR_TOKENS_ENABLED = 'true';
process.env.CALLER_HMAC_KEY = 'test-hmac-key';
delete process.env.V2_COMPONENT_SHARE_WRITES_ENABLED;

const { makeShare, writeOwnShare } = await import('../chat/shareStore.ts');
const { GUEST_COOKIE, issueGuestCookie } = await import('../tokens/guest.ts');

test('an owner withdraws and fixes a component page while new pages are paused', async (t) => {
    const calls: string[] = [];

    t.mock.method(globalThis, 'fetch', async (input: string | URL, init?: RequestInit) => {
        const { pathname } = new URL(input);
        const method = init?.method ?? 'GET';

        calls.push(`${method} ${pathname}`);

        return method === 'DELETE'
            ? new Response(null, { status: 204, headers: { 'cache-control': CACHE.noStore } })
            : componentJson(
                  {
                      ...COMPONENT_BASE,
                      id: PAGE,
                      kind: 'page',
                      items: [],
                      live: false,
                  },
                  { headers: { etag: '"6f6e65"' } },
              );
    });

    const write = (action: 'snapshot' | 'delete') =>
        writeOwnShare(new Headers(), { shareId: PAGE, userId: 'owner', action });

    process.env.V2_COMPONENTS_ENABLED = 'true';

    for (const [action, method] of [
        ['snapshot', 'PATCH'],
        ['delete', 'DELETE'],
    ] as const) {
        assert.equal(await write(action), 'done');
        assert.ok(calls.splice(0).includes(`${method} /v2/components/${PAGE}`), action);
    }

    // A new share still takes the v1 store.
    await makeShare(new Headers(), null, {
        kind: 'canvas',
        latest: true,
        title: 'T',
        cards: [{ component_id: PAGE, revision: 1 }],
        payload: {},
    }).catch(() => undefined);
    assert.deepEqual(calls.splice(0), ['POST /api/presentation/shares']);

    delete process.env.V2_COMPONENTS_ENABLED;
    assert.equal(await write('delete'), 'not_found');
    assert.deepEqual(calls, []);
});

test("a change made during an owner's write can be outlived by a second try", async (t) => {
    process.env.V2_COMPONENTS_ENABLED = 'true';
    t.after(() => delete process.env.V2_COMPONENTS_ENABLED);
    t.mock.method(globalThis, 'fetch', async (_input: string | URL, init?: RequestInit) =>
        init?.method === 'PATCH'
            ? problemReply(
                  412,
                  'edit_conflict',
                  {},
                  { etag: '"74776f"', 'cache-control': CACHE.componentWrite },
              )
            : componentJson(
                  { ...COMPONENT_BASE, id: PAGE, kind: 'page', items: [], live: true },
                  { headers: { etag: '"6f6e65"' } },
              ),
    );

    await assert.rejects(
        writeOwnShare(new Headers(), { shareId: PAGE, userId: 'owner', action: 'snapshot' }),
        { code: 'edit_conflict', status: 412, retryable: true },
    );
});

test('a retried submit makes one page, and two shares of the same cards make two', async (t) => {
    const card = 'comp_0000000000000000000000000C';
    const source = {
        dataset: datasetRef('spec_00000000000000000000000000000061'),
        version: 'cv_00000000000000000000000000000061',
    };
    type Made = {
        id: string;
        kind: string;
        revision: number;
        items?: string[];
        title?: string;
        source?: object;
    };
    const made = new Map<string, Made>([
        [card, { ...COMPONENT_BASE, id: card, kind: 'line', title: 'Aid', source }],
    ]);
    const byKey = new Map<string, { id: string; body: string }>();
    let failPublish = true;

    // dfo-apis' creates, each under the key its caller sends.
    t.mock.method(globalThis, 'fetch', async (input: string | URL, init?: RequestInit) => {
        const { pathname } = new URL(input);
        const headers = new Headers(init?.headers);
        const sent = init?.body ? JSON.parse(String(init.body)) : null;

        if (init?.method === 'POST') {
            const key = headers.get('idempotency-key') ?? '';
            const body = String(init.body);
            const earlier = byKey.get(key);

            if (!/^[A-Za-z0-9_-]{16,128}$/.test(key)) {
                return problemReply(400, 'request_invalid');
            }

            if (earlier) {
                return earlier.body === body
                    ? componentJson(made.get(earlier.id))
                    : problemReply(422, 'idempotency_key_reused');
            }

            const id = `comp_${String(made.size).padStart(26, '0')}`;

            byKey.set(key, { id, body });
            // A create names its dataset by id, and the answer by reference.
            made.set(id, {
                ...COMPONENT_BASE,
                ...(sent.kind === 'page' && { live: true }),
                ...sent,
                ...(sent.source && {
                    source: { ...sent.source, dataset: datasetRef(sent.source.dataset) },
                }),
                id,
            });

            return componentJson(made.get(id), { status: 201 });
        }

        const id = pathname.split('/').at(-1)!;
        const found = made.get(id)!;

        if (init?.method === 'PATCH') {
            if (sent.published && failPublish) {
                return problemReply(503, 'service_unavailable');
            }

            made.set(id, {
                ...found,
                revision: found.revision + 1,
                ...(sent.fix ? { live: false } : { published: true }),
            });

            return componentJson(made.get(id));
        }

        return componentJson(
            {
                ...found,
                ...(new URL(input).searchParams.has('expand') && {
                    items: found.items?.map((item) => made.get(item)),
                }),
            },
            { headers: { etag: `"${found.revision}"` } },
        );
    });

    Object.assign(process.env, {
        V2_COMPONENTS_ENABLED: 'true',
        V2_COMPONENT_SHARE_WRITES_ENABLED: 'true',
    });
    t.after(() => {
        delete process.env.V2_COMPONENTS_ENABLED;
        delete process.env.V2_COMPONENT_SHARE_WRITES_ENABLED;
    });

    const guest = {
        cookie: `${GUEST_COOKIE}=${issueGuestCookie('test-hmac-key')}`,
        'x-forwarded-for': '203.0.113.7',
    };
    const submit = (key?: string, title = 'Canvas') =>
        makeShare(new Headers({ ...guest, ...(key && { 'idempotency-key': key }) }), null, {
            kind: 'canvas',
            latest: false,
            title,
            cards: [{ component_id: card, revision: 1 }],
            payload: {
                widgets: [
                    { id: 'chart', kind: 'chart', slot: 0 },
                    { id: 'one', kind: 'text', body: 'Note' },
                    { id: 'two', kind: 'text', body: 'Note' },
                ],
            },
        });
    const pages = () => [...made.values()].filter(({ kind }) => kind === 'page').length;
    const notes = () => [...made.values()].filter(({ kind }) => kind === 'note').length;

    await assert.rejects(submit('first-share-key'), { code: 'service_unavailable' });
    failPublish = false;

    const first = await submit('first-share-key');

    assert.deepEqual(await submit('first-share-key'), first);
    assert.deepEqual([pages(), notes()], [1, 2]);

    const second = await submit('second-share-key');

    assert.notEqual(second.id, first.id);
    assert.deepEqual([pages(), notes()], [2, 4]);

    // Another body under one key is another page, and so is a request that
    // sends no key.
    await submit('second-share-key', 'Renamed');
    await submit();
    await submit();
    assert.equal(pages(), 5);
});

test('a snapshot that stores the values of v2 cards is made only when dfo-apis serves each card', async (t) => {
    const refs = ['comp_0000000000000000000000000A', 'comp_0000000000000000000000000B'];
    const saved = {
        id: 'conv',
        sessionId: null,
        componentRefs: [],
        title: 'T',
        updatedAt: 1,
        messages: [],
        activity: [],
        turnCount: 1,
        pinnedIds: ['c0', 'c1'],
        removedIds: [],
        layout: {},
        textCards: [],
        widgets: refs.map((component_id, at) => ({
            kind: 'chart',
            id: `c${at}`,
            turn: 1,
            chartType: 'line',
            title: 'Aid',
            categories: ['2024'],
            series: [{ label: 'Kenya', values: [1] }],
            ref: { component_id, revision: 1 },
        })),
    };
    const calls: string[] = [];
    let second: () => Response;

    t.mock.method(globalThis, 'fetch', async (input: string | URL, init?: RequestInit) => {
        const { pathname } = new URL(input);
        const id = pathname.split('/').at(-1);

        calls.push(init?.method ?? 'GET');

        return id === refs[1]
            ? second()
            : componentJson({ ...COMPONENT_BASE, id: refs[0], kind: 'line' });
    });
    Object.assign(process.env, {
        V2_COMPONENTS_ENABLED: 'true',
        V2_COMPONENT_SHARE_WRITES_ENABLED: 'true',
    });
    t.after(() => {
        delete process.env.V2_COMPONENTS_ENABLED;
        delete process.env.V2_COMPONENT_SHARE_WRITES_ENABLED;
    });

    for (const kind of ['conversation', 'canvas'] as const) {
        const make = () =>
            makeShare(new Headers(), null, {
                kind,
                latest: false,
                title: 'T',
                cards: [],
                payload: saved,
            });

        second = () => problemReply(410, 'component_withdrawn');
        await assert.rejects(make(), {
            code: 'share_cards_refused',
            cards: [{ cause: 'unavailable', id: 'c1' }],
        });

        second = () => problemReply(503, 'service_unavailable');
        await assert.rejects(make(), { code: 'service_unavailable', retryable: true });
        assert.deepEqual(calls.splice(0), ['GET', 'GET', 'GET', 'GET'], kind);

        // Served, so the share is made.
        second = () => componentJson({ ...COMPONENT_BASE, id: refs[1], kind: 'line' });
        await make().catch(() => undefined);
        assert.deepEqual(calls.splice(0), ['GET', 'GET', 'POST'], kind);
    }
});
