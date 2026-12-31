import '../../../lib/test/serverModules.ts';

import assert from 'node:assert/strict';
import test from 'node:test';
import { registerHooks } from 'node:module';
import { setImmediate } from 'node:timers/promises';
import {
    apisReplies,
    CACHE,
    COMPONENT_BASE,
    componentJson,
    datasetRef,
    problemReply,
} from '../../../lib/test/contractBodies.ts';
import { lineDrawing } from '../../../lib/test/lineDrawing.ts';
import { SERVICE_TOKEN, withMetadata } from '../../../lib/test/siteProof.ts';

const SHARE = 'Abcd1234';
const PAGE = 'comp_00000000000000000000000001';
// The ids of the cards, short of their last character.
const ITEM = 'comp_0000000000000000000000000';
const OLD_CARD = 'cmp_0000000000000000000000000';
// The old frame of each card, short of its last character.
const OLD_FRAME = 'cv_0000000000000000000000000000007';
const APIS = 'http://127.0.0.1:29996';
const PAGE_READ = `/v2/components/${PAGE}`;
const SHARE_READ = `/internal/presentation/shares/${SHARE}`;
const DRAWING = `/internal/presentation/components/${PAGE}/drawing`;

process.env.SEARCH_API_BASE = APIS;
process.env.K_SERVICE = 'website';

registerHooks({
    resolve(specifier, context, nextResolve) {
        return nextResolve(specifier === 'next/server' ? 'next/server.js' : specifier, context);
    },
});

const DRAWN = { headers: { 'cache-control': CACHE.noStore } };
const drawingJson = (body: object) => componentJson(body, DRAWN);

const { proxy } = await import('../../../proxy.ts');
const { NextRequest } = await import('next/server.js');

test('issued share and embed URLs redirect only to readable equivalent component pages', async (t) => {
    let kind = 'canvas';
    // Each card of the share: its kind, and whether its selection holds an intent.
    let cards: [kind: string, intent: boolean][] = [['line', true]];
    // What the page serves for the card at a place, when it is not the card with its chart.
    let undrawn: Record<number, object | string> = {};
    let mode = 'snapshot';
    let legacyVersion = 'cv_00000000000000000000000000000061';
    // Whether the old frame of the card at a place leads to the one its component draws. When
    // set, each card has an old frame of its own.
    let sameFrame: ((at: number) => boolean) | null = null;
    let underWay = 0;
    let mostUnderWay = 0;
    let empty = false;
    let pageLive: boolean | null = null;
    let mapped = true;
    let code: string | undefined;
    let pageRevision = 1;
    let withdrawn = false;
    let onPageRead = () => {};
    let payload: object | null = null;
    let layout: object[] | null = null;
    const calls: string[] = [];
    const cardBody = (at: number) => {
        const [itemKind, intent] = cards[at]!;

        return {
            ...COMPONENT_BASE,
            id: `${ITEM}${at + 2}`,
            kind: itemKind,
            ...(intent && { select: { intent: {} } }),
            source: {
                dataset: datasetRef('spec_00000000000000000000000000000061'),
                ...(mode === 'snapshot' ? { version: 'cv_00000000000000000000000000000061' } : {}),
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
        };
    };
    const drawnCard = (at: number) => {
        const card = cardBody(at);

        return {
            ...card,
            payload: {
                ...card.payload,
                chart: lineDrawing(card.id, { revision: 1, version: card.drawn_on.version }),
            },
        };
    };
    const visit = (path: string, method = 'GET') =>
        proxy(new NextRequest(`https://developmentfinance.org${path}`, { method }));
    // A visit after the last decision was forgotten.
    const call = (path: string, method?: string) => {
        t.mock.timers.tick(60_000);

        return visit(path, method);
    };

    t.mock.timers.enable({ apis: ['Date'] });

    t.mock.method(
        globalThis,
        'fetch',
        withMetadata(
            apisReplies(async (url: string | URL, init?: RequestInit) => {
                const { origin, pathname } = new URL(url);

                assert.equal(origin, APIS);
                assert.equal(init?.redirect, 'manual');
                calls.push(pathname);

                if (pathname === `/v2/components/${SHARE}` && withdrawn) {
                    return problemReply(410, 'component_withdrawn');
                }

                if (pathname === `/v2/components/${SHARE}`) {
                    return mapped
                        ? new Response(null, {
                              status: 308,
                              headers: { Location: `/v2/components/${PAGE}` },
                          })
                        : problemReply(404, 'not_found');
                }

                if (pathname === SHARE_READ) {
                    assert.equal(
                        new Headers(init?.headers).get('x-dfo-service-token'),
                        SERVICE_TOKEN,
                    );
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
                            served_since: null,
                            card: empty
                                ? null
                                : {
                                      component_id: `${OLD_CARD}${at + 2}`,
                                      revision: 1,
                                      frame: {
                                          spec_id: 'spec_00000000000000000000000000000061',
                                          content_version: sameFrame
                                              ? `${OLD_FRAME}${at}`
                                              : legacyVersion,
                                      },
                                  },
                        })),
                    });
                }

                if (pathname === DRAWING) {
                    onPageRead();
                    assert.equal(
                        new Headers(init?.headers).get('x-dfo-service-token'),
                        SERVICE_TOKEN,
                    );

                    const page = {
                        ...COMPONENT_BASE,
                        id: PAGE,
                        kind: 'page',
                        title: 'Pinned data',
                        live: pageLive ?? mode === 'live',
                        revision: pageRevision,
                        revisions: Array.from({ length: pageRevision }, (_, at) => ({
                            revision: pageRevision - at,
                            created_at: COMPONENT_BASE.created_at,
                        })),
                        items: cards.map((_, at) => undrawn[at] ?? drawnCard(at)),
                        ...(layout && { layout }),
                    };

                    return code
                        ? componentJson({ ...page, share_code: code }, DRAWN)
                        : drawingJson(page);
                }

                if (pathname === PAGE_READ) {
                    const page = {
                        ...COMPONENT_BASE,
                        id: PAGE,
                        kind: 'page',
                        live: true,
                        items: [],
                        revision: pageRevision,
                        revisions: [
                            { revision: pageRevision, created_at: COMPONENT_BASE.created_at },
                        ],
                    };

                    return code
                        ? componentJson({ ...page, share_code: code })
                        : componentJson(page);
                }

                if (sameFrame && pathname.includes(OLD_FRAME)) {
                    const same = sameFrame(Number(pathname.at(-1)));

                    mostUnderWay = Math.max(mostUnderWay, ++underWay);
                    await setImmediate();
                    underWay--;

                    return same
                        ? new Response(null, {
                              status: 308,
                              headers: {
                                  'cache-control': CACHE.short,
                                  Location: pathname.replace(
                                      /[^/]+$/,
                                      'cv_00000000000000000000000000000061',
                                  ),
                              },
                          })
                        : problemReply(404, 'not_found');
                }

                assert.equal(
                    pathname,
                    '/v2/datasets/spec_00000000000000000000000000000061/versions/cv_00000000000000000000000000000062',
                );

                return problemReply(404, 'not_found');
            }),
        ),
    );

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

    // A page with a code is addressed by it.
    code = 'Page5678';
    assert.equal(
        (await call(`/embed/${SHARE}`)).headers.get('location'),
        'https://developmentfinance.org/embed/Page5678',
    );

    // A page made from the share has the share's id as its code, and is served there.
    const servedBy = async (path: string) =>
        (await call(path)).headers
            .get('x-middleware-rewrite')
            ?.replace('https://developmentfinance.org', '');

    code = SHARE;
    assert.equal(await servedBy(`/s/${SHARE}`), `/s/${PAGE}`);
    assert.equal(await servedBy(`/embed/${SHARE}`), `/embed/${PAGE}`);

    // The files the page links name its revision, and the share's own files stay the share's.
    assert.equal(
        await servedBy(`/s/${SHARE}/data.csv?page_revision=1&slot=1`),
        `/s/${PAGE}/data.csv?page_revision=1&slot=1`,
    );
    for (const path of [
        `/s/${SHARE}/data.csv?slot=1`,
        `/api/share/${SHARE}/embed-fallback`,
        `/api/share/${SHARE}/cards/${OLD_CARD}2/data`,
        `/embed/${SHARE}?pin=historic`,
    ]) {
        assert.equal((await call(path)).headers.get('x-middleware-next'), '1', path);
    }

    // The API states no code for a page that cannot hold the share's note, so an edit to the page
    // leaves the share at its link.
    payload = { textCards: [{ id: 'note', kind: 'text', body: 'Keep this text' }] };
    code = undefined;
    pageRevision = 2;
    for (const path of [`/s/${SHARE}`, `/embed/${SHARE}`, `/s/${SHARE}/data.csv?slot=1`]) {
        assert.equal((await call(path)).headers.get('x-middleware-next'), '1', path);
    }

    // A share whose arrangement the page lacks stays until the owner edits the page.
    payload = { ratios: { a: 2 } };
    code = SHARE;
    pageRevision = 1;
    assert.equal(await servedBy(`/s/${SHARE}`), undefined);
    pageRevision = 2;
    for (const [path, moved] of [
        [`/s/${SHARE}`, true],
        [`/embed/${SHARE}?utm_source=mail`, true],
        [`/embed/${SHARE}?foot=host`, false],
        [`/embed/${SHARE}?pin=historic`, false],
        [`/s/${SHARE}/data.csv?slot=1`, true],
        [`/api/share/${SHARE}/embed-fallback`, true],
        [`/s/${SHARE}/data.csv?slot=1&component_id=${OLD_CARD}2&revision=1`, false],
        [`/api/share/${SHARE}/cards/${OLD_CARD}2/data`, false],
    ] as const) {
        assert.equal(await servedBy(path), moved ? path.replace(SHARE, PAGE) : undefined, path);
    }
    pageRevision = 1;
    payload = null;
    code = undefined;

    calls.length = 0;
    assert.equal(
        (await call(`/embed/${SHARE}?pin=historic`)).headers.get('x-middleware-next'),
        '1',
    );
    assert.equal((await call(`/s/${SHARE}`, 'POST')).headers.get('x-middleware-next'), '1');
    assert.deepEqual(calls, [`/v2/components/${SHARE}`, SHARE_READ, PAGE_READ]);

    // A link moves only when every card of its page draws.
    const moves = async () => {
        calls.length = 0;
        const { status } = await call(`/s/${SHARE}`);

        return {
            moved: status === 308,
            pageReads: calls.filter((path) => path === DRAWING).length,
        };
    };

    for (const itemKind of ['line', 'bar', 'table', 'key_number']) {
        cards = [[itemKind, false]];
        assert.deepEqual(await moves(), { moved: false, pageReads: 1 }, itemKind);
    }
    cards = [
        ['line', true],
        ['table', false],
    ];
    assert.deepEqual(await moves(), { moved: false, pageReads: 1 });

    // Several cards move only with an arrangement that the page holds.
    const saved = { col: 0, row: 0, w: 22, h: 14 };
    const held = { place: 'new_line', width: 22, height: 14 };
    const column = Array.from({ length: 5 }, (_, slot) => ({ id: `${slot}`, kind: 'chart', slot }));

    cards = column.map(() => ['line', true]);
    for (const unarranged of [null, { widgets: column, layout: {}, order: [] }]) {
        payload = unarranged;
        for (const surface of ['s', 'embed']) {
            assert.equal((await call(`/${surface}/${SHARE}`)).status, 200);
        }
    }
    payload = {
        widgets: column,
        layout: Object.fromEntries(
            column.map(({ id, slot }) => [id, { ...saved, row: slot * saved.h }]),
        ),
    };
    layout = column.map(() => held);
    assert.deepEqual(await moves(), { moved: true, pageReads: 1 });

    // A card without its chart keeps the link, and so does one the page cannot show.
    t.mock.method(console, 'error', () => {});
    for (const card of [cardBody(1), { ...drawnCard(1), revision: 2 }, cardBody(1).id]) {
        undrawn = { 1: card };
        assert.deepEqual(await moves(), { moved: false, pageReads: 1 });
    }
    undrawn = {};

    // The old frames are asked about three at a time, up to the first that is another.
    const frameChecks = () => calls.filter((path) => path.includes(OLD_FRAME)).length;

    sameFrame = () => true;
    assert.equal((await moves()).moved, true);
    assert.deepEqual([frameChecks(), mostUnderWay], [5, 3]);
    sameFrame = (at) => at !== 1;
    assert.deepEqual(await moves(), { moved: false, pageReads: 1 });
    assert.equal(frameChecks(), 3);
    sameFrame = null;
    cards = [['line', true]];
    payload = null;
    layout = null;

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
    payload = { textCards: [{ id: 'note', kind: 'text', body: 'Keep this text' }] };
    assert.equal((await call(`/s/${SHARE}`)).headers.get('x-middleware-next'), '1');

    // A share moves only to a page that looks as it was saved, on the page and in an embed.
    const widgets = [{ id: 'a', kind: 'chart', slot: 0 }];

    for (const [label, body, page, status] of [
        ['the site theme', { widgets, theme: { preset: 'default', overrides: {} } }, null, 308],
        ['its own theme', { widgets, theme: { preset: 'dark', overrides: {} } }, null, 200],
        ['one card with no arrangement', { widgets, layout: {}, order: [] }, null, 308],
        ['an arrangement the page lacks', { widgets, layout: { a: saved } }, null, 200],
        ['rows the page lacks', { widgets, order: [[['a']]] }, null, 200],
        ['a plot shape the page lacks', { widgets, ratios: { a: 2 } }, [held], 200],
        ['an arrangement the page holds', { widgets, layout: { a: saved } }, [held], 308],
        ['another arrangement', { widgets, layout: { a: { ...saved, w: 30 } } }, [held], 200],
    ] as const) {
        payload = body;
        layout = page && [...page];
        for (const surface of ['s', 'embed']) {
            assert.equal((await call(`/${surface}/${SHARE}`)).status, status, label);
        }
    }
    layout = null;
    payload = null;
    for (kind of ['search', 'conversation']) {
        assert.equal((await call(`/s/${SHARE}`)).headers.get('x-middleware-next'), '1');
    }

    // Either decision holds for a minute, on the page and in an embed, while a withdrawal shows at
    // once.
    kind = 'canvas';
    for (const intent of [true, false]) {
        const status = intent ? 308 : 200;

        cards = [['line', intent]];
        assert.equal((await call(`/s/${SHARE}`)).status, status);
        cards = [['line', !intent]];
        t.mock.timers.tick(59_999);
        for (const surface of ['s', 'embed']) {
            calls.length = 0;

            const { headers, status: answered } = await visit(`/${surface}/${SHARE}`);

            assert.equal(answered, status);
            assert.equal(
                headers.get('location'),
                intent ? `https://developmentfinance.org/${surface}/${PAGE}` : null,
            );
            assert.deepEqual(calls, [`/v2/components/${SHARE}`, SHARE_READ]);
        }
        withdrawn = true;
        assert.equal((await visit(`/s/${SHARE}`)).status, 410);
        withdrawn = false;
        t.mock.timers.tick(1);
        assert.equal((await visit(`/s/${SHARE}`)).status, intent ? 200 : 308);
    }

    // A reader who leaves cuts the reads short, which decides nothing.
    cards = [['line', true]];
    t.mock.timers.tick(60_000);

    const reader = new AbortController();

    onPageRead = () => {
        reader.abort();
        throw reader.signal.reason;
    };
    await proxy(
        new NextRequest(`https://developmentfinance.org/s/${SHARE}`, { signal: reader.signal }),
    );
    onPageRead = () => {};
    assert.equal((await visit(`/s/${SHARE}`)).status, 308);

    // The three seconds running out decides that the link stays, for a minute too.
    const deadline = new AbortController();
    const limit = t.mock.method(AbortSignal, 'timeout', () => deadline.signal);

    onPageRead = () => {
        deadline.abort(new DOMException('Timed out', 'TimeoutError'));
        throw deadline.signal.reason;
    };
    assert.equal((await call(`/s/${SHARE}`)).status, 200);
    limit.mock.restore();
    onPageRead = () => {};
    calls.length = 0;
    assert.equal((await visit(`/s/${SHARE}`)).status, 200);
    assert.deepEqual(calls, [`/v2/components/${SHARE}`, SHARE_READ]);
    assert.equal((await call(`/s/${SHARE}`)).status, 308);

    mapped = false;
    assert.equal((await call(`/s/${SHARE}`)).headers.get('x-middleware-next'), '1');
});

test("a component page's code serves the page, its files and its embed at the address asked for", async (t) => {
    const CODE = 'Page5678';
    const calls: string[] = [];
    let read = () =>
        componentJson({
            ...COMPONENT_BASE,
            id: PAGE,
            kind: 'page',
            live: true,
            items: [],
            share_code: CODE,
        });

    t.mock.timers.enable({ apis: ['Date'], now: 1_000_000_000 });
    t.mock.method(console, 'error', () => {});
    t.mock.method(
        globalThis,
        'fetch',
        withMetadata(
            apisReplies(async (url: string | URL) => {
                const { pathname } = new URL(url);

                calls.push(pathname);

                if (pathname === `/v2/components/${CODE}`) {
                    return new Response(null, { status: 308, headers: { Location: PAGE_READ } });
                }
                if (pathname === PAGE_READ) return read();

                assert.equal(pathname, `/internal/presentation/shares/${CODE}`);

                return problemReply(404, 'not_found');
            }),
        ),
    );
    const visit = (path: string, method = 'GET') =>
        proxy(new NextRequest(`https://developmentfinance.org${path}`, { method }));
    const servedBy = async (path: string, method?: string) =>
        (await visit(path, method)).headers
            .get('x-middleware-rewrite')
            ?.replace('https://developmentfinance.org', '');

    for (const [path, method] of [
        [`/s/${CODE}`, 'GET'],
        [`/s/${CODE}?_rsc=held`, 'GET'],
        [`/embed/${CODE}?foot=host`, 'HEAD'],
        [`/s/${CODE}/data.csv?slot=1`, 'GET'],
        [`/s/${CODE}/download?slot=1`, 'GET'],
        [`/api/share/${CODE}/embed-fallback`, 'GET'],
    ] as const) {
        assert.equal(await servedBy(path, method), path.replace(CODE, PAGE), path);
    }

    // The page's visitors get the cookie that any page gives them, and its files none.
    assert.equal((await visit(`/embed/${CODE}`)).headers.has('set-cookie'), false);
    assert.equal(
        (await visit(`/s/${CODE}`)).headers.has('set-cookie'),
        (await visit('/about')).headers.has('set-cookie'),
    );

    // Whether the id is a code holds for a minute, so a file is served on one read.
    calls.length = 0;
    await visit(`/s/${CODE}/data.csv?slot=1`);
    assert.deepEqual(calls, [`/v2/components/${CODE}`]);

    // A withdrawn page is gone from its code at once.
    read = () => problemReply(410, 'component_withdrawn');
    assert.equal((await visit(`/s/${CODE}`)).status, 410);

    // An old id that only leads to the page is no code of it, so a share taken down stays so.
    t.mock.timers.tick(60_000);
    read = () =>
        componentJson({ ...COMPONENT_BASE, id: PAGE, kind: 'page', live: true, items: [] });
    assert.equal((await visit(`/s/${CODE}`)).headers.get('x-middleware-next'), '1');
});
