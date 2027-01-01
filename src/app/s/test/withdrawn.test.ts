// Before the CSV route, which loads next/cache.
import '../../../lib/test/nextCacheStub.ts';
import '../../../lib/test/serverModules.ts';

import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { registerHooks } from 'node:module';
import test from 'node:test';
import {
    apisReplies,
    codedPageJson,
    COMPONENT_BASE,
    componentJson,
    problemReply,
} from '../../../lib/test/contractBodies.ts';

const APIS = 'http://127.0.0.1:29996';
const SHARE = 'Abcd1234';
const ROOT = 'https://developmentfinance.org';
const ALIAS = `/v2/components/${SHARE}`;
const SHARE_READ = `/internal/presentation/shares/${SHARE}`;
const PAGE_ID = 'comp_00000000000000000000000001';
const PAGE = `/v2/components/${PAGE_ID}`;
const DRAWING = `/internal/presentation/components/${PAGE_ID}/drawing`;
process.env.SEARCH_API_BASE = APIS;
process.env.LIVE_REFRESH_PRINCIPAL = 'withdrawn-test-refresh';

registerHooks({
    resolve(specifier, context, nextResolve) {
        return nextResolve(specifier === 'next/server' ? 'next/server.js' : specifier, context);
    },
});

const { config, proxy } = await import('../../../proxy.ts');
const { GET: shareCsv } = await import('../[id]/data.csv/route.ts');
const { NextRequest } = await import('next/server.js');
const { unstable_doesMiddlewareMatch } =
    await import('next/dist/experimental/testing/server/index.js');

const next = (response: Response) => response.headers.get('x-middleware-next') === '1';

const matches = (url: string) => unstable_doesMiddlewareMatch({ config, nextConfig: {}, url });

const request = (pathname: string, method = 'GET') =>
    new NextRequest(`${ROOT}${pathname}`, {
        method,
        headers: {
            'If-None-Match': '"stale"',
            'If-Modified-Since': 'Thu, 17 Dec 2026 10:00:00 GMT',
        },
    });

const gone = (code = 'component_withdrawn') => problemReply(410, code);

test('a withdrawn alias blocks cached page, embed and slot responses without redirects', async (t) => {
    process.env.V2_COMPONENTS_ENABLED = 'true';
    delete process.env.V2_COMPONENT_SHARE_REDIRECTS_ENABLED;
    const seen: string[] = [];
    t.mock.method(
        globalThis,
        'fetch',
        apisReplies(async (input: string | URL, init: RequestInit) => {
            const url = new URL(input);
            assert.equal(url.origin, APIS);
            assert.equal(init?.cache, 'no-store');
            assert.equal(init?.redirect, 'manual');
            assert.equal(new Headers(init.headers).get('if-none-match'), null);
            assert.equal(new Headers(init.headers).get('if-modified-since'), null);
            seen.push(url.pathname);
            return url.pathname === ALIAS ? gone() : new Response('Cached legacy data');
        }),
    );
    const reads = [
        [`/s/${SHARE}`, 'GET', 'html'],
        [`/s/%41${SHARE.slice(1)}?_rsc=held`, 'GET', 'html'],
        [`/embed/${SHARE}?pin=historic`, 'GET', 'html'],
        [`/embed/%41${SHARE.slice(1)}`, 'GET', 'html'],
        [`/embed/${SHARE}`, 'HEAD', 'html'],
        [`/s/${SHARE}/data.csv?slot=1`, 'GET', 'problem+json'],
        [`/s/${SHARE}/download?part=1`, 'GET', 'problem+json'],
        [`/s/${SHARE}/download/preparing`, 'GET', 'problem+json'],
        [`/api/share/${SHARE}/embed-fallback`, 'GET', 'problem+json'],
        [`/api/share/${SHARE}/cards/1/data?slot=1`, 'GET', 'problem+json'],
        [`/api/share/${SHARE}/cards/1/refresh?slot=1`, 'POST', 'problem+json'],
    ] as const;

    for (const [url, method, representation] of reads) {
        assert.equal(matches(url), true, url);
        const response = await proxy(request(url, method));
        assert.equal(response.status, 410, url);
        assert.equal(next(response), false, url);
        assert.equal(response.headers.get('cache-control'), 'private, no-store');
        assert.equal(response.headers.get('x-robots-tag'), 'noindex');
        assert.equal(response.headers.has('etag'), false);
        assert.equal(
            response.headers.get('access-control-allow-origin'),
            url.includes('/data.csv') ? '*' : null,
            url,
        );
        assert.ok(response.headers.get('content-type')?.includes(representation), url);
        if (method === 'HEAD') assert.equal(await response.text(), '');
        else if (representation === 'html') {
            assert.equal(
                (await response.text()).includes('target="_blank"'),
                url.startsWith('/embed/'),
            );
        } else if (representation === 'problem+json') {
            assert.equal((await response.json()).code, 'component_withdrawn');
        }
    }

    assert.deepEqual(
        seen,
        reads.map(() => ALIAS),
    );
    delete process.env.V2_COMPONENTS_ENABLED;
    assert.equal(next(await proxy(request(`/embed/${SHARE}`))), true);
    assert.equal(seen.length, reads.length);
});

test('withdrawal also wins over a redirect candidate and retains fallback on other responses', async (t) => {
    process.env.V2_COMPONENTS_ENABLED = 'true';
    process.env.V2_COMPONENT_SHARE_REDIRECTS_ENABLED = 'true';
    // Next's testing import patches console.error into a call that throws
    // outside a request.
    const logged = t.mock.method(console, 'error', () => {});
    let alias = () => gone();
    let target = () => gone();
    const calls: string[] = [];
    t.mock.method(
        globalThis,
        'fetch',
        apisReplies(async (input: string | URL) => {
            const path = new URL(input).pathname;
            calls.push(path);
            if (path === ALIAS) return alias();
            if (path === DRAWING) return target();
            if (path === PAGE) {
                return componentJson({
                    ...COMPONENT_BASE,
                    id: PAGE_ID,
                    kind: 'page',
                    live: false,
                    items: [],
                });
            }
            assert.equal(path, SHARE_READ);
            return Response.json({
                id: SHARE,
                title: 'Cached legacy share',
                kind: 'canvas',
                mode: 'snapshot',
                revision: 1,
                created_at: '2026-12-17T00:00:00Z',
                payload: null,
                slots: [
                    {
                        slot: 1,
                        served_since: null,
                        card: {
                            component_id: 'cmp_00000000000000000000000002',
                            revision: 1,
                            frame: {
                                spec_id: 'spec_00000000000000000000000000000061',
                                content_version: 'cv_00000000000000000000000000000061',
                            },
                        },
                    },
                ],
            });
        }),
    );

    assert.equal((await proxy(request(`/s/${SHARE}`))).status, 410);
    assert.deepEqual(calls.splice(0), [ALIAS]);
    alias = () => new Response(null, { status: 308, headers: { Location: PAGE } });
    assert.equal((await proxy(request(`/s/${SHARE}`))).status, 410);
    assert.deepEqual(calls.splice(0), [ALIAS, SHARE_READ, PAGE, DRAWING]);
    target = () => gone('version_expired');
    assert.equal(next(await proxy(request(`/s/${SHARE}`))), true);
    assert.deepEqual(calls.splice(0), [ALIAS, SHARE_READ, DRAWING]);
    alias = () => problemReply(404, 'not_found');
    assert.equal(next(await proxy(request(`/s/${SHARE}?held=1`))), true);
    assert.deepEqual(calls.splice(0), [ALIAS, SHARE_READ]);
    logged.mock.resetCalls();
    // A refusal that may pass is logged, and the share is still checked.
    alias = () => problemReply(503, 'service_unavailable');
    assert.equal(next(await proxy(request(`/s/${SHARE}`))), true);
    assert.deepEqual(calls.splice(0), [ALIAS, SHARE_READ]);
    assert.equal(logged.mock.callCount(), 1);
    logged.mock.resetCalls();
    alias = () => {
        throw new Error('Backend is unavailable');
    };
    assert.equal(next(await proxy(request(`/embed/${SHARE}?held=1`))), true);
    assert.equal(next(await proxy(request(`/s/${SHARE}`))), true);
    assert.deepEqual(
        logged.mock.calls.map(({ arguments: args }) => args),
        Array.from({ length: 2 }, () => [
            'operation_failed',
            { operation: 'share_alias_read', error: 'ComponentError' },
        ]),
    );
    assert.deepEqual(calls.splice(0, 1), [ALIAS]);
    assert.deepEqual(calls.splice(0), [ALIAS]);
    assert.equal(next(await proxy(request(`/s/${SHARE}`, 'POST'))), true);
    assert.equal(next(await proxy(request(`/api/share/${SHARE}`, 'DELETE'))), true);
    assert.deepEqual(calls, []);
});

test("a withdrawn component's page answers 410 in the embed's words, and any other read is left to the page", async (t) => {
    process.env.V2_COMPONENTS_ENABLED = 'true';
    const logged = t.mock.method(console, 'error', () => {});
    let answer = () => gone();
    const calls: string[] = [];
    t.mock.method(
        globalThis,
        'fetch',
        apisReplies(async (input: string | URL) => {
            calls.push(new URL(input).pathname);
            return answer();
        }),
    );
    const page = `/s/${PAGE.split('/').at(-1)}`;
    const embedWords = /<p>([^<]+)<\/p>/.exec(
        await readFile(new URL('../../embed/not-found.tsx', import.meta.url), 'utf8'),
    )?.[1];
    const response = await proxy(request(page));

    assert.equal(response.status, 410);
    assert.ok(embedWords);

    const html = await response.text();
    const tokens = await readFile(
        new URL('../../../styles/_variables.scss', import.meta.url),
        'utf8',
    );
    const colours = html.match(/#[0-9a-f]{3,6}\b/g) ?? [];

    assert.ok(html.includes(`<h1>${embedWords}</h1>`));
    assert.match(html, /<a href="\/">/);
    assert.doesNotMatch(html, /<script|<link|url\(|@import/);
    assert.ok(colours.length);
    assert.deepEqual(
        colours.filter((colour) => !tokens.includes(`: ${colour};`)),
        [],
    );
    answer = () => gone('version_withdrawn');
    assert.equal((await proxy(request(page, 'HEAD'))).status, 410);
    assert.deepEqual(calls.splice(0), [PAGE, PAGE]);

    for (const other of [
        () => gone('version_expired'),
        () => problemReply(404, 'not_found'),
        () => {
            throw new Error('Backend is unavailable');
        },
    ]) {
        answer = other;
        assert.equal(next(await proxy(request(page))), true);
    }

    assert.equal(logged.mock.callCount(), 1);
    calls.splice(0);
    assert.equal(next(await proxy(request(page, 'POST'))), true);
    assert.equal(next(await proxy(request(`${page}/download`))), true);

    const ahead = request(page);

    ahead.headers.set('Sec-Purpose', 'prefetch;prerender');
    assert.equal(next(await proxy(ahead)), true);
    assert.deepEqual(calls, []);
});

test('historical share metadata withdrawal blocks pages with only the versions switch enabled', async (t) => {
    delete process.env.V2_COMPONENTS_ENABLED;
    process.env.V2_VERSIONS_ENABLED = 'true';
    t.after(() => {
        delete process.env.V2_VERSIONS_ENABLED;
    });
    const calls: string[] = [];
    t.mock.method(
        globalThis,
        'fetch',
        apisReplies(async (input, init) => {
            const { origin, pathname } = new URL(String(input));
            assert.equal(origin, APIS);
            assert.equal(pathname, SHARE_READ);
            assert.equal(init?.cache, 'no-store');
            assert.equal(init?.redirect, 'manual');
            const outbound = new Headers(init?.headers);
            assert.equal(outbound.get('x-dfo-principal'), 'withdrawn-test-refresh');
            assert.equal(outbound.get('if-none-match'), null);
            calls.push(pathname);
            return gone('version_withdrawn');
        }),
    );
    for (const [pathname, method] of [
        [`/s/${SHARE}`, 'GET'],
        [`/embed/${SHARE}`, 'HEAD'],
    ]) {
        const response = await proxy(request(pathname, method));
        assert.equal(response.status, 410);
        assert.equal(response.headers.get('cache-control'), 'private, no-store');
        assert.equal(response.headers.get('x-robots-tag'), 'noindex');
        if (method === 'HEAD') assert.equal(await response.text(), '');
    }
    assert.deepEqual(calls, [SHARE_READ, SHARE_READ]);
});

test("every answer of a share's CSV route is readable from any origin", async (t) => {
    process.env.V2_COMPONENTS_ENABLED = 'true';
    t.after(() => {
        delete process.env.V2_COMPONENTS_ENABLED;
    });

    const page = () =>
        codedPageJson({
            ...COMPONENT_BASE,
            id: PAGE_ID,
            kind: 'page',
            items: [],
            live: true,
            share_code: SHARE,
        });
    const answers: Record<string, () => Response> = {
        [ALIAS]: () => new Response(null, { status: 308, headers: { Location: PAGE } }),
        [PAGE]: page,
    };

    t.mock.method(
        globalThis,
        'fetch',
        apisReplies(async (input: string | URL) => {
            const answer = answers[new URL(input).pathname];

            return answer ? answer() : problemReply(404, 'not_found');
        }),
    );

    for (const [id, query, status] of [
        [SHARE, '?slot=1', 307],
        ['Unknown1', '?slot=1', 404],
        [PAGE_ID, '?slot=1', 404],
    ] as const) {
        const { status: got, headers } = await shareCsv(request(`/s/${id}/data.csv${query}`), {
            params: Promise.resolve({ id }),
        });

        assert.equal(got, status, `${id}${query}`);
        assert.equal(headers.get('access-control-allow-origin'), '*', id);
        assert.equal(headers.get('access-control-expose-headers'), 'Link, Retry-After', id);
    }
});
