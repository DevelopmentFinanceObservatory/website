import '../../test/serverModules.ts';

import assert from 'node:assert/strict';
import { AsyncLocalStorage } from 'node:async_hooks';
import test from 'node:test';
import { registerHooks } from 'node:module';

import type { AdmissionPlan } from '../limitCounter.ts';

Reflect.set(globalThis, 'AsyncLocalStorage', AsyncLocalStorage);
const { NextRequest } = await import('next/server.js');
const { accessDeps } = await import('../forward.ts');
const { retiredRoute } = await import('../retiredRoutes.ts');
const { legacyApi } = await import('../sunset.ts');
const { proxyCodeEntry } = await import('../proxyCodes.ts');
const tombstone = await import('../../../app/api/tombstones/[[...path]]/route.ts');
const configHook = registerHooks({
    resolve(specifier, context, nextResolve) {
        return specifier === '@sentry/nextjs/config'
            ? {
                  url: 'data:text/javascript,export const withSentryConfig = (config) => config',
                  shortCircuit: true,
              }
            : nextResolve(specifier, context);
    },
});
Object.defineProperty(globalThis, '__dirname', { value: process.cwd(), configurable: true });
const { default: nextConfig } = await import('../../../../next.config.ts');
Reflect.deleteProperty(globalThis, '__dirname');
configHook.deregister();
const { unstable_getResponseFromNextConfig, getRewrittenUrl } =
    await import('next/dist/experimental/testing/server/index.js');
const legacySearch = await import('../../../app/api/legacy-search/[...path]/route.ts');
const presentationFallback = await import('../../../app/api/presentation/[...path]/route.ts');
const apiCardRows =
    await import('../../../app/api/presentation/components/[id]/revisions/[revision]/data/route.ts');

const dataset = `spec_${'1'.repeat(32)}`;
const version = `cv_${'2'.repeat(32)}`;
const req = (path: string, method = 'GET', headers?: HeadersInit) =>
    new NextRequest(`https://developmentfinance.org${path}`, { method, headers });

const retirement = (request: ReturnType<typeof req>): Response => {
    const handler = tombstone[request.method as keyof typeof tombstone];

    assert.ok(handler);
    return handler(request);
};

test.afterEach(() => {
    delete process.env.V1_ROUTE_RETIREMENTS;
    delete process.env.V1_ROUTE_NOTICES;
});

test('default and invalid settings preserve the existing mirror', async () => {
    let calls = 0;
    const existing = legacyApi(() => {
        calls++;
        return new Response('existing response');
    });
    const path = `/api/v1/datasets/${dataset}/${version}`;

    for (const setting of [undefined, '{', '{"datasets":true}', '["graph"]']) {
        if (setting === undefined) delete process.env.V1_ROUTE_RETIREMENTS;
        else process.env.V1_ROUTE_RETIREMENTS = setting;

        const answer = await existing(req(path));

        assert.equal(answer.status, 200);
        assert.equal(await answer.text(), 'existing response');
    }

    assert.equal(calls, 4);
});

test('issued dataset links redirect to the v2 read, and explain a selection the read drops', async () => {
    process.env.V1_ROUTE_RETIREMENTS = '["datasets"]';

    for (const path of ['/api/datasets', '/api/v1/datasets']) {
        for (const [suffix, expected] of [
            ['', ''],
            [`/${version}`, `/versions/${version}`],
        ]) {
            const href = `/v2/datasets/${dataset}${expected}`;
            const moved = retiredRoute(req(`${path}/${dataset}${suffix}`));

            assert.equal(moved?.status, 308);
            assert.equal(moved.headers.get('location'), href);

            const answer = retiredRoute(req(`${path}/${dataset}${suffix}?format=csv`));

            assert.equal(answer?.status, 410);
            assert.equal(answer.headers.get('location'), null);
            const body = await answer.json();
            assert.equal(body.code, 'route_removed');
            assert.equal(body.action, 'stop');
            assert.deepEqual(body.next, [{ method: 'GET', href }]);
        }
    }

    const read = retirement(req(`/api/v1/datasets/${dataset}/${version}?format=csv`));

    assert.equal(read.status, 410);
    assert.equal(read.headers.get('cache-control'), 'no-store');
    assert.equal(proxyCodeEntry('route_removed')?.title, 'Gone');
});

test('retired dataset reads expose recovery to keyed browsers on an allowed origin', async () => {
    process.env.V1_ROUTE_RETIREMENTS = '["datasets"]';
    const origin = 'https://preview.developmentfinance.org';
    // A selection keeps the read from redirecting, so it answers the recovery.
    const path = `/api/v1/datasets/${dataset}/${version}?format=csv`;

    for (const [credential, value] of [
        ['authorization', 'Bearer dfo_browser_control'],
        ['x-api-key', 'dfo_browser_control'],
    ] as const) {
        const preflight = retirement(
            req(path, 'OPTIONS', {
                origin,
                'access-control-request-method': 'GET',
                'access-control-request-headers': `${credential}, x-dfo-client`,
            }),
        );
        assert.equal(preflight.status, 204);
        assert.equal(preflight.headers.get('access-control-allow-origin'), origin);
        assert.equal(preflight.headers.get('access-control-allow-methods'), 'GET');
        assert.equal(preflight.headers.get('access-control-allow-credentials'), null);
        const headers = (preflight.headers.get('access-control-allow-headers') ?? '').toLowerCase();
        assert.ok(headers.includes(credential));
        assert.ok(headers.includes('x-dfo-client'));

        const answer = retirement(
            req(path, 'GET', { origin, [credential]: value, 'x-dfo-client': 'browser' }),
        );
        assert.equal(answer.status, 410);
        assert.equal(answer.headers.get('access-control-allow-origin'), origin);
        assert.match(answer.headers.get('vary') ?? '', /\bOrigin\b/i);
        assert.match(answer.headers.get('access-control-expose-headers') ?? '', /X-DFO-Trace-Id/i);
        assert.equal(answer.headers.get('cache-control'), 'no-store');
        assert.equal((await answer.json()).code, 'route_removed');
    }
});

test('retired dataset recovery keeps public reads and restricts credentialed CORS', async () => {
    process.env.V1_ROUTE_RETIREMENTS = '["datasets"]';
    const path = `/api/v1/datasets/${dataset}/${version}?format=csv`;
    const origin = 'https://preview.developmentfinance.org.example.test';

    for (const [asked, credentials, allowOrigin] of [
        ['x-dfo-client', {}, '*'],
        ['x-api-key, x-dfo-client', { 'x-api-key': 'dfo_browser_control' }, null],
    ] as const) {
        const preflight = retirement(
            req(path, 'OPTIONS', {
                origin,
                'access-control-request-method': 'GET',
                'access-control-request-headers': asked,
            }),
        );
        const answer = retirement(req(path, 'GET', { origin, ...credentials }));

        assert.equal(preflight.status, 204);
        assert.equal(preflight.headers.get('access-control-allow-origin'), allowOrigin);
        assert.equal(answer.headers.get('access-control-allow-origin'), allowOrigin);
        assert.equal(answer.status, 410);
        assert.equal((await answer.json()).code, 'route_removed');
    }

    const head = retirement(
        req(path, 'OPTIONS', {
            origin: 'https://preview.developmentfinance.org',
            'access-control-request-method': 'HEAD',
            'access-control-request-headers': 'authorization',
        }),
    );
    assert.doesNotMatch(head.headers.get('access-control-allow-headers') ?? '', /authorization/i);
});

test('derived file recovery opens the mapped dataset without claiming to serve the old bytes', async () => {
    process.env.V1_ROUTE_RETIREMENTS = '["datasets"]';
    const ops = `ops_${'a'.repeat(32)}`;
    const ocv = `ocv_${'b'.repeat(32)}`;
    for (const suffix of ['', '/file', `/files/${'c'.repeat(64)}`]) {
        const path = `/api/v1/datasets/derived/${ops}/${ocv}${suffix}`;
        const answer = retiredRoute(req(path));
        assert.equal(answer?.status, 410);
        assert.deepEqual((await answer.json()).next, [
            { method: 'GET', href: `/v2/datasets/${ops}` },
        ]);
        const head = retiredRoute(req(path, 'HEAD'));
        assert.equal(head?.status, 410);
        assert.equal(await head.text(), '');
    }
});

test('a different dataset selector or any saved component row export needs recovery', async () => {
    process.env.V1_ROUTE_RETIREMENTS = '["datasets","components"]';

    for (const selectors of [
        'group_by=recipient&format=csv',
        'format=bundle&bundle=original',
        'format=parquet',
    ]) {
        const refused = retiredRoute(req(`/api/v1/datasets/${dataset}/${version}?${selectors}`));
        const body = await refused?.json();

        assert.equal(refused?.status, 410);
        assert.equal(refused?.headers.get('location'), null);
        assert.equal(body.code, 'route_removed');
        assert.equal(body.action, 'stop');
        assert.equal(body.retryable, false);
        assert.deepEqual(body.next, [
            { method: 'GET', href: `/v2/datasets/${dataset}/versions/${version}` },
        ]);
    }

    for (const revision of ['1', '3']) {
        for (const selectors of ['', '?format=csv', '?format=xlsx&bundle=zip']) {
            const refused = await apiCardRows.GET(
                req(`/api/presentation/components/abc/revisions/${revision}/data${selectors}`),
                { params: Promise.resolve({ id: 'abc', revision }) },
            );
            const body = await refused.json();

            assert.equal(refused.status, 410);
            assert.equal(refused.headers.get('location'), null);
            assert.deepEqual(body.next, [
                { method: 'GET', href: `/v2/components/abc?revision=${revision}` },
            ]);
        }
    }
});

test('unversioned Presentation fallback answers retired paths without exposing an upstream', async () => {
    const path = `/api/presentation/frames/${dataset}/${version}`;

    const unknown = await presentationFallback.GET(req(path));

    assert.equal(unknown.status, 404);
    assert.equal((await unknown.json()).code, 'not_found');

    process.env.V1_ROUTE_RETIREMENTS = '["components"]';
    const refused = await presentationFallback.GET(req(path));

    assert.equal(refused.status, 410);
    assert.deepEqual((await refused.json()).next, [
        { method: 'GET', href: `/v2/datasets/${dataset}/versions/${version}` },
    ]);
});

test('fixed, live and cleared slots keep v1 replies until the slot retirement group is on', async () => {
    const slots = [
        { id: 'fixed', rows: 'country,value\nKenya,2\n', status: 200 },
        { id: 'live', rows: 'country,value\nKenya,3\n', status: 200 },
        { id: 'empty', rows: 'No data', status: 404 },
    ];
    let calls = 0;

    for (const { id, rows, status } of slots) {
        const handler = legacyApi(() => {
            calls++;
            return new Response(rows, { status });
        });
        const path = `/api/v1/presentation/shares/${id}/slots/0/data?format=csv`;

        process.env.V1_ROUTE_RETIREMENTS = '["share-writes"]';

        const legacy = await handler(req(path));
        assert.equal(legacy.status, status);
        assert.equal(await legacy.text(), rows);

        process.env.V1_ROUTE_RETIREMENTS = '["share-slots"]';

        const retired = await handler(req(path));
        assert.equal(retired.status, 410);
        assert.equal(retired.headers.get('location'), null);
        assert.deepEqual((await retired.json()).next, [
            { method: 'GET', href: `/v2/components/${id}?expand=items` },
        ]);
        assert.equal(retiredRoute(req(`/api/v1/presentation/shares/${id}`)), null);
    }

    assert.equal(calls, 3);
});

test('Graph retirement keeps the Explorer routes and encodes slash-delimited ids as one query value', async () => {
    process.env.V1_ROUTE_RETIREMENTS = '["graph"]';

    const documentation = retirement(req('/api/v1/graph/documentation/dc/base/WDI'));

    assert.equal(documentation.status, 410);
    assert.equal(documentation.headers.get('location'), null);
    assert.deepEqual((await documentation.json()).next, [
        { method: 'GET', href: '/v2/graph/node/detail?id=dc%2Fbase%2FWDI' },
    ]);
    assert.equal(retiredRoute(req('/api/v1/graph/schema')), null);
    assert.equal(retiredRoute(req('/api/v1/graph/schema/terms/un_system')), null);
    assert.equal(retiredRoute(req('/api/v1/graph/schema/search')), null);
    assert.equal(retiredRoute(req('/api/v1/graph/schema/check', 'POST')), null);
    assert.equal(retiredRoute(req('/api/v1/graph/unknown'))?.status, 404);
    assert.equal(retiredRoute(req('/api/v1/graph/documentation/dc%2Fbase%2FWDI'))?.status, 404);
    assert.equal(retiredRoute(req('/api/v1/graph/schema/node/dc/Foo')), null);
    assert.equal(retiredRoute(req('/api/graph/schema/node/dc/Foo')), null);
    assert.equal(retiredRoute(req('/api/graph/schema/node/'))?.status, 404);
});

test('retired public Graph listings keep preflight and return indicator recovery', async () => {
    process.env.V1_ROUTE_RETIREMENTS = '["graph"]';
    const path = '/api/v1/graph/variables/table';
    const headers = { origin: 'https://reader.test', 'access-control-request-method': 'GET' };
    const preflight = retiredRoute(req(path, 'OPTIONS', headers));
    const reply = retiredRoute(req(path, 'GET', { origin: headers.origin }));

    assert.equal(preflight?.status, 204);
    assert.equal(preflight?.headers.get('access-control-allow-origin'), '*');
    assert.match(preflight?.headers.get('access-control-allow-headers') ?? '', /If-None-Match/);
    assert.equal(reply?.status, 410);
    assert.equal(reply.headers.get('location'), null);
    assert.deepEqual((await reply.json()).next, [
        { method: 'GET', href: '/v2/graph/node?kind=indicator&format=parquet' },
    ]);
    assert.match(reply?.headers.get('access-control-expose-headers') ?? '', /Location/);
});

test('site search and stored observations stay available after public route retirement', async (t) => {
    t.mock.method(accessDeps, 'visitorLimits', () => false);
    t.mock.method(accessDeps, 'admit', async (plan: AdmissionPlan) => ({
        refusedBy: null,
        verdicts: {
            minute: { allowed: true, limit: plan.minute.limit, remaining: 1, reset: 30 },
        },
    }));
    process.env.V1_ROUTE_RETIREMENTS = '["search","datasets"]';
    const names = ['SEARCH_API_BASE', 'V2_SEARCH_ENABLED', 'V2_VERSIONS_ENABLED'];
    const settings = new Map(names.map((name) => [name, process.env[name]]));

    process.env.SEARCH_API_BASE = 'https://apis.test';
    delete process.env.V2_SEARCH_ENABLED;
    process.env.V2_VERSIONS_ENABLED = 'true';
    t.after(() => {
        for (const [name, value] of settings) {
            if (value === undefined) delete process.env[name];
            else process.env[name] = value;
        }
    });

    const headers = { 'sec-fetch-site': 'same-origin' };
    const calls: string[] = [];

    t.mock.method(globalThis, 'fetch', async (url: string, init?: RequestInit) => {
        const path = new URL(url).pathname;
        calls.push(`${init?.method ?? 'GET'} ${path}`);

        return path.endsWith('/observations')
            ? Response.json({ code: 'snapshot_revoked' }, { status: 410 })
            : Response.json({ items: [] });
    });

    assert.equal(retiredRoute(req('/api/search/options', 'POST', headers))?.status, 410);
    assert.equal(
        retiredRoute(req(`/api/v1/datasets/${dataset}/${version}/observations`, 'GET', headers))
            ?.status,
        410,
    );
    const options = '/api/legacy-search/search/options';
    const optionsContext = { params: Promise.resolve({ path: ['search', 'options'] }) };
    const available = await legacySearch.POST(req(options, 'POST', headers), optionsContext);

    assert.equal(available.status, 200);
    assert.deepEqual(await available.json(), { items: [] });
    assert.equal((await legacySearch.POST(req(options, 'POST'), optionsContext)).status, 404);
    assert.equal(
        (
            await legacySearch.POST(req('/api/legacy-search/datasets/register', 'POST', headers), {
                params: Promise.resolve({ path: ['datasets', 'register'] }),
            })
        ).status,
        404,
    );

    process.env.V2_SEARCH_ENABLED = 'true';
    assert.equal(
        (await legacySearch.POST(req(options, 'POST', headers), optionsContext)).status,
        404,
    );

    const observations = await legacySearch.GET(
        req(`/api/legacy-search/datasets/${dataset}/${version}/observations`, 'GET', headers),
        { params: Promise.resolve({ path: ['datasets', dataset, version, 'observations'] }) },
    );

    for (const digest of ['c5'.repeat(32), 'sha256:' + 'c5'.repeat(32)]) {
        const file = await legacySearch.GET(
            req(
                `/api/legacy-search/datasets/${dataset}/${version}/files/${digest}`,
                'GET',
                headers,
            ),
            { params: Promise.resolve({ path: ['datasets', dataset, version, 'files', digest] }) },
        );
        assert.equal(file.status, 200);
    }

    assert.equal(observations.status, 410);
    assert.equal((await observations.json()).code, 'snapshot_revoked');
    assert.deepEqual(calls, [
        'POST /api/search/options',
        `GET /api/datasets/${dataset}/${version}/observations`,
        `GET /api/datasets/${dataset}/${version}/files/${'c5'.repeat(32)}`,
        `GET /api/datasets/${dataset}/${version}/files/sha256:${'c5'.repeat(32)}`,
    ]);
});

test('Next rewrites public family paths to the real tombstone handler', async () => {
    process.env.V1_ROUTE_RETIREMENTS = '["datasets","search","graph"]';
    for (const prefix of ['/api', '/api/v1']) {
        for (const path of [
            `${prefix}/datasets/${dataset}/${version}?format=csv`,
            `${prefix}/search/options`,
            `${prefix}/graph/variables/table`,
        ]) {
            const configured = await unstable_getResponseFromNextConfig({
                url: `https://developmentfinance.org${path}`,
                nextConfig,
            });
            const rewritten = getRewrittenUrl(configured);
            assert.ok(rewritten);
            const original = req(path, path.endsWith('/options') ? 'POST' : 'GET');
            const target = new NextRequest(rewritten, {
                method: original.method,
                headers: original.headers,
            });
            const response = retirement(target);
            assert.equal(response.status, 410);
            assert.equal((await response.json()).code, 'route_removed');
        }
        const source = `${prefix}/datasets/${dataset}/${version}`;
        const configured = await unstable_getResponseFromNextConfig({
            url: `https://developmentfinance.org${source}`,
            nextConfig,
        });
        const rewritten = getRewrittenUrl(configured);
        assert.ok(rewritten);
        const response = retirement(new NextRequest(rewritten));
        assert.equal(response.status, 308);
        assert.equal(
            response.headers.get('location'),
            `/v2/datasets/${dataset}/versions/${version}`,
        );
    }
    const unrelated = await unstable_getResponseFromNextConfig({
        url: 'https://developmentfinance.org/api/search-restore',
        nextConfig,
    });
    assert.equal(getRewrittenUrl(unrelated), null);
});

test('disabled, unknown and malformed tombstone requests never call v1', async (t) => {
    t.mock.method(globalThis, 'fetch', () => {
        throw new Error('unexpected upstream call');
    });
    for (const path of [
        '/api/tombstones/v1/datasets/bad/id',
        '/api/tombstones/v1/search/options',
        '/api/tombstones/not-a-family',
    ]) {
        const response = retirement(req(path));
        assert.equal(response.status, 404);
    }
});

test('rewritten keyed dataset preflight and recovery retain CORS', async () => {
    process.env.V1_ROUTE_RETIREMENTS = '["datasets"]';
    const origin = 'https://preview.developmentfinance.org';
    for (const prefix of ['/api', '/api/v1']) {
        const path = `${prefix}/datasets/${dataset}/${version}?format=csv`;
        const configured = await unstable_getResponseFromNextConfig({
            url: `https://developmentfinance.org${path}`,
            nextConfig,
        });
        const rewritten = getRewrittenUrl(configured);
        assert.ok(rewritten);
        const preflight = tombstone.OPTIONS(
            new NextRequest(rewritten, {
                method: 'OPTIONS',
                headers: {
                    origin,
                    'access-control-request-method': 'GET',
                    'access-control-request-headers': 'authorization',
                },
            }),
        );
        assert.equal(preflight.status, 204);
        assert.equal(preflight.headers.get('access-control-allow-origin'), origin);
        assert.match(preflight.headers.get('access-control-allow-headers') ?? '', /authorization/i);
        const response = tombstone.GET(
            new NextRequest(rewritten, {
                headers: { origin, authorization: 'Bearer dfo_browser_control' },
            }),
        );
        assert.equal(response.status, 410);
        assert.equal(response.headers.get('access-control-allow-origin'), origin);
        assert.deepEqual((await response.json()).next, [
            { method: 'GET', href: `/v2/datasets/${dataset}/versions/${version}` },
        ]);
    }
});
