import '../../../lib/test/serverModules.ts';

import assert from 'node:assert/strict';
import test from 'node:test';
import { registerHooks } from 'node:module';
import {
    apisReplies,
    COMPONENT_BASE,
    componentJson,
    datasetRef,
    problemReply,
} from '../../../lib/test/contractBodies.ts';

const SHARE = 'Abcd1234';
const PAGE = 'comp_00000000000000000000000001';
// The ids of the cards, short of their last character.
const ITEM = 'comp_0000000000000000000000000';
const OLD_CARD = 'cmp_0000000000000000000000000';
const APIS = 'http://127.0.0.1:29996';

process.env.SEARCH_API_BASE = APIS;

registerHooks({
    resolve(specifier, context, nextResolve) {
        return nextResolve(specifier === 'next/server' ? 'next/server.js' : specifier, context);
    },
});

const { proxy } = await import('../../../proxy.ts');
const { NextRequest } = await import('next/server.js');

test('issued share and embed URLs redirect only to readable equivalent component pages', async (t) => {
    let kind = 'canvas';
    // Each card of the share: its kind, and whether its selection holds an intent.
    let cards: [kind: string, intent: boolean][] = [['table', true]];
    let mode = 'snapshot';
    let legacyVersion = 'cv_00000000000000000000000000000061';
    let empty = false;
    let pageLive: boolean | null = null;
    let mapped = true;
    let payload: object | null = null;
    const calls: string[] = [];
    const call = (path: string, method = 'GET') =>
        proxy(new NextRequest(`https://developmentfinance.org${path}`, { method }));

    t.mock.method(
        globalThis,
        'fetch',
        apisReplies(async (url: string | URL, init?: RequestInit) => {
            const { origin, pathname } = new URL(url);

            assert.equal(origin, APIS);
            assert.equal(init?.redirect, 'manual');
            calls.push(pathname);

            if (pathname === `/v2/components/${SHARE}`) {
                return mapped
                    ? new Response(null, {
                          status: 308,
                          headers: { Location: `/v2/components/${PAGE}` },
                      })
                    : problemReply(404, 'not_found');
            }

            if (pathname === `/api/presentation/shares/${SHARE}`) {
                return Response.json({
                    id: SHARE,
                    title: 'Pinned data',
                    kind,
                    mode,
                    created_at: '2026-12-17T00:00:00Z',
                    revision: 1,
                    payload,
                    slots: cards.map((_, at) => ({
                        slot: at + 1,
                        card: empty
                            ? null
                            : {
                                  component_id: `${OLD_CARD}${at + 2}`,
                                  revision: 1,
                                  frame: {
                                      spec_id: 'spec_00000000000000000000000000000061',
                                      content_version: legacyVersion,
                                  },
                              },
                    })),
                });
            }

            if (pathname === `/v2/components/${PAGE}`) {
                return componentJson({
                    ...COMPONENT_BASE,
                    id: PAGE,
                    kind: 'page',
                    title: 'Pinned data',
                    live: pageLive ?? mode === 'live',
                    items: cards.map(([itemKind, intent], at) => ({
                        ...COMPONENT_BASE,
                        id: `${ITEM}${at + 2}`,
                        kind: itemKind,
                        ...(intent && { select: { intent: {} } }),
                        source: {
                            dataset: datasetRef('spec_00000000000000000000000000000061'),
                            ...(mode === 'snapshot'
                                ? { version: 'cv_00000000000000000000000000000061' }
                                : {}),
                        },
                        drawn_on: {
                            version: 'cv_00000000000000000000000000000061',
                            ...(mode === 'live' ? { since: COMPONENT_BASE.created_at } : {}),
                        },
                        payload: {
                            rows: [
                                {
                                    stat_var: 'sv',
                                    stat_var_label: 'Aid',
                                    time_period: '2020',
                                    value: 1,
                                },
                            ],
                        },
                    })),
                });
            }

            assert.equal(
                pathname,
                '/v2/datasets/spec_00000000000000000000000000000061/versions/cv_00000000000000000000000000000062',
            );

            return problemReply(404, 'not_found');
        }),
    );

    process.env.V2_COMPONENTS_ENABLED = 'true';
    delete process.env.V2_COMPONENT_SHARE_REDIRECTS_ENABLED;
    assert.equal((await call(`/s/${SHARE}`)).headers.get('x-middleware-next'), '1');
    assert.deepEqual(calls, [`/v2/components/${SHARE}`]);

    process.env.V2_COMPONENT_SHARE_REDIRECTS_ENABLED = 'true';
    for (const [surface, method] of [
        ['s', 'GET'],
        ['embed', 'HEAD'],
    ]) {
        const response = await call(`/${surface}/${SHARE}`, method);
        assert.equal(response.status, 308);
        // Next refuses a relative Location from the proxy.
        assert.equal(
            response.headers.get('location'),
            `https://developmentfinance.org/${surface}/${PAGE}`,
        );
        assert.equal(response.headers.has('set-cookie'), false);
    }

    calls.length = 0;
    assert.equal(
        (await call(`/embed/${SHARE}?pin=historic`)).headers.get('x-middleware-next'),
        '1',
    );
    assert.equal((await call(`/s/${SHARE}`, 'POST')).headers.get('x-middleware-next'), '1');
    assert.deepEqual(calls, [`/v2/components/${SHARE}`]);

    // A link moves only when every card of its page can draw.
    for (const itemKind of ['line', 'bar', 'table', 'key_number']) {
        cards = [[itemKind, true]];
        assert.equal((await call(`/s/${SHARE}`)).status, 308, itemKind);
        cards = [[itemKind, false]];
        assert.equal((await call(`/s/${SHARE}`)).headers.get('x-middleware-next'), '1', itemKind);
    }

    for (const intent of [true, false]) {
        cards = [
            ['line', true],
            ['table', intent],
        ];
        assert.equal((await call(`/s/${SHARE}`)).status, intent ? 308 : 200);
    }
    cards = [['table', true]];

    mode = 'live';
    assert.equal((await call(`/embed/${SHARE}`)).status, 308);
    for (const [share, page] of [
        ['live', false],
        ['snapshot', true],
    ] as const) {
        mode = share;
        pageLive = page;
        assert.equal((await call(`/embed/${SHARE}`)).headers.get('x-middleware-next'), '1', share);
    }
    mode = 'live';
    pageLive = null;
    legacyVersion = 'cv_00000000000000000000000000000062';
    assert.equal((await call(`/embed/${SHARE}`)).headers.get('x-middleware-next'), '1');
    legacyVersion = 'cv_00000000000000000000000000000061';
    empty = true;
    assert.equal((await call(`/s/${SHARE}`)).headers.get('x-middleware-next'), '1');
    empty = false;
    payload = { textCards: [{ id: 'note', body: 'Keep this text' }] };
    assert.equal((await call(`/s/${SHARE}`)).headers.get('x-middleware-next'), '1');
    payload = null;
    for (kind of ['search', 'conversation']) {
        assert.equal((await call(`/s/${SHARE}`)).headers.get('x-middleware-next'), '1');
    }

    mapped = false;
    assert.equal((await call(`/s/${SHARE}`)).headers.get('x-middleware-next'), '1');
});
