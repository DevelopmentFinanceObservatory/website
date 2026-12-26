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

const SHARE = 'Abcd1234';
const PAGE = 'comp_00000000000000000000000001';
// The ids of the cards, short of their last character.
const ITEM = 'comp_0000000000000000000000000';
const OLD_CARD = 'cmp_0000000000000000000000000';
// The old frame of each card, short of its last character.
const OLD_FRAME = 'cv_0000000000000000000000000000007';
const APIS = 'http://127.0.0.1:29996';

process.env.SEARCH_API_BASE = APIS;
process.env.LIVE_REFRESH_PRINCIPAL = 'redirect-test-refresh';

registerHooks({
    resolve(specifier, context, nextResolve) {
        return nextResolve(specifier === 'next/server' ? 'next/server.js' : specifier, context);
    },
});

const drawingJson = (body: object) =>
    componentJson(body, { headers: { 'cache-control': CACHE.noStore } });

const { proxy } = await import('../../../proxy.ts');
const { NextRequest } = await import('next/server.js');

test('issued share and embed URLs redirect only to readable equivalent component pages', async (t) => {
    let kind = 'canvas';
    // Each card of the share: its kind, and whether its selection holds an intent.
    let cards: [kind: string, intent: boolean][] = [['line', true]];
    // What the drawing of the card at a place answers, when it is not its chart.
    let undrawn: Record<number, (signal: AbortSignal) => Response | Promise<Response>> = {};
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
    // The drawing of the card at a place, with `changes` to what its reply says.
    const drawnReply = (at: number, changes: object = {}) => {
        const card = cardBody(at);

        return drawingJson({
            ...card,
            payload: {
                ...card.payload,
                chart: lineDrawing(card.id, { revision: 1, version: card.drawn_on.version }),
            },
            ...changes,
        });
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
                                      content_version: sameFrame
                                          ? `${OLD_FRAME}${at}`
                                          : legacyVersion,
                                  },
                              },
                    })),
                });
            }

            if (pathname === `/v2/components/${PAGE}`) {
                onPageRead();

                return componentJson({
                    ...COMPONENT_BASE,
                    id: PAGE,
                    kind: 'page',
                    title: 'Pinned data',
                    live: pageLive ?? mode === 'live',
                    items: cards.map((_, at) => cardBody(at)),
                    ...(layout && { layout }),
                });
            }

            const drawn = /^\/internal\/presentation\/components\/comp_0{25}(\d)\/drawing$/.exec(
                pathname,
            );

            if (drawn) {
                const at = Number(drawn[1]) - 2;

                assert.equal(
                    new Headers(init?.headers).get('x-dfo-principal'),
                    process.env.LIVE_REFRESH_PRINCIPAL,
                );

                return undrawn[at]?.(init!.signal!) ?? drawnReply(at);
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

    // A link moves only when every card of its page draws.
    const moves = async () => {
        calls.length = 0;
        const { status } = await call(`/s/${SHARE}`);

        return { moved: status === 308, drawings: calls.filter((path) => /drawing$/.test(path)) };
    };

    for (const itemKind of ['line', 'bar', 'table', 'key_number']) {
        cards = [[itemKind, false]];
        assert.deepEqual(await moves(), { moved: false, drawings: [] }, itemKind);
    }
    cards = [
        ['line', true],
        ['table', false],
    ];
    assert.deepEqual(await moves(), { moved: false, drawings: [] });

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
    assert.equal((await moves()).moved, true);
    assert.equal(new Set((await moves()).drawings).size, 5);

    // The rows and the intent stay, as an older dfo-apis serves a mapped card.
    const untilCalledOff = (signal: AbortSignal) =>
        new Promise<Response>((_, reject) => {
            signal.addEventListener('abort', () => reject(signal.reason));
        });
    const logged = t.mock.method(console, 'error', () => {});
    for (const [label, answer] of [
        ['refused', () => problemReply(404, 'not_found')],
        ['no chart', () => drawingJson(cardBody(1))],
        ['withdrawn', () => problemReply(410, 'version_withdrawn')],
        ['another revision', () => drawnReply(1, { revision: 2 })],
        [
            'another version',
            () => drawnReply(1, { drawn_on: { version: 'cv_00000000000000000000000000000062' } }),
        ],
    ] as const) {
        undrawn = { 0: untilCalledOff, 1: answer, 2: untilCalledOff };
        logged.mock.resetCalls();

        const { moved, drawings } = await moves();

        assert.equal(moved, false, label);
        // The cards past the first three are never asked for.
        assert.equal(drawings.length, 3, label);
        // Nor is a read that this one called off an outage.
        assert.equal(logged.mock.callCount(), 1, label);
    }
    undrawn = {};

    // The old frames are asked about three at a time, before any drawing, up to the first that
    // is another.
    const frameChecks = () => calls.filter((path) => path.includes(OLD_FRAME)).length;

    sameFrame = () => true;
    assert.equal((await moves()).moved, true);
    assert.deepEqual([frameChecks(), mostUnderWay], [5, 3]);
    sameFrame = (at) => at !== 1;
    assert.deepEqual(await moves(), { moved: false, drawings: [] });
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
            assert.deepEqual(calls, [`/v2/components/${SHARE}`]);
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

    undrawn = {
        0: () => {
            reader.abort();
            throw reader.signal.reason;
        },
    };
    await proxy(
        new NextRequest(`https://developmentfinance.org/s/${SHARE}`, { signal: reader.signal }),
    );
    undrawn = {};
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
    assert.deepEqual(calls, [`/v2/components/${SHARE}`]);
    assert.equal((await call(`/s/${SHARE}`)).status, 308);

    mapped = false;
    assert.equal((await call(`/s/${SHARE}`)).headers.get('x-middleware-next'), '1');
});
