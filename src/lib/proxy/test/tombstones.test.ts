import '../../test/serverModules.ts';

import assert from 'node:assert/strict';
import test from 'node:test';

import type { AdmissionPlan } from '../limitCounter.ts';

const { NextRequest } = await import('next/server.js');
const { accessDeps } = await import('../forward.ts');
const { retiredRoute } = await import('../retiredRoutes.ts');
const { legacyApi } = await import('../sunset.ts');
const { proxyCodeEntry } = await import('../proxyCodes.ts');
const catchAll = await import('../../../app/api/v1/[[...path]]/route.ts');
const legacySearch = await import('../../../app/api/legacy-search/[...path]/route.ts');
const presentationFallback = await import('../../../app/api/presentation/[...path]/route.ts');
const playground = await import('../../../app/api/docs/playground/route.ts');

const dataset = `spec_${'1'.repeat(32)}`;
const version = `cv_${'2'.repeat(32)}`;
const req = (path: string, method = 'GET', headers?: HeadersInit) =>
    new NextRequest(`https://developmentfinance.org${path}`, { method, headers });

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
    assert.equal((await catchAll.GET(req('/api/v1/missing'))).status, 404);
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

    const read = await catchAll.GET(req(`/api/v1/datasets/${dataset}/${version}?format=csv`));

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
        const preflight = await catchAll.OPTIONS(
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

        const answer = await catchAll.GET(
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
        const preflight = await catchAll.OPTIONS(
            req(path, 'OPTIONS', {
                origin,
                'access-control-request-method': 'GET',
                'access-control-request-headers': asked,
            }),
        );
        const answer = await catchAll.GET(req(path, 'GET', { origin, ...credentials }));

        assert.equal(preflight.status, 204);
        assert.equal(preflight.headers.get('access-control-allow-origin'), allowOrigin);
        assert.equal(answer.headers.get('access-control-allow-origin'), allowOrigin);
        assert.equal(answer.status, 410);
        assert.equal((await answer.json()).code, 'route_removed');
    }

    const head = await catchAll.OPTIONS(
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
            const refused = await presentationFallback.GET(
                req(`/api/presentation/components/abc/revisions/${revision}/data${selectors}`),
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

    const documentation = await catchAll.GET(req('/api/v1/graph/documentation/dc/base/WDI'));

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

test('the docs playground answers a retired path as the route does, and refuses an unlisted one', async (t) => {
    process.env.V1_ROUTE_RETIREMENTS = '["datasets","graph"]';
    const { DOCS_API_REFERENCE } = process.env;
    process.env.DOCS_API_REFERENCE = 'on';
    t.after(() => {
        if (DOCS_API_REFERENCE === undefined) delete process.env.DOCS_API_REFERENCE;
        else process.env.DOCS_API_REFERENCE = DOCS_API_REFERENCE;
    });
    const upstream = t.mock.method(globalThis, 'fetch', () => Promise.reject(new Error('fetch')));
    const origin = 'https://developmentfinance.org';

    for (const [path, status, code] of [
        ['/api/v1/graph/documentation/dc/base/WDI', 410, 'route_removed'],
        [`/api/v1/datasets/${dataset}/${version}?format=csv`, 410, 'route_removed'],
        ['/api/v1/graph/schema', 404, 'not_found'],
    ] as const) {
        const target = new URLSearchParams({ url: `${origin}${path}` });
        const answer = await playground.POST(
            req(`/api/docs/playground?${target}`, 'POST', { host: new URL(origin).host, origin }),
        );

        assert.equal(answer.status, status, path);
        assert.equal((await answer.json()).code, code, path);
    }

    assert.equal(upstream.mock.callCount(), 0);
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

test('site search and stored observations stay available during rollback after public route retirement', async (t) => {
    t.mock.method(accessDeps, 'visitorLimits', () => false);
    t.mock.method(accessDeps, 'admit', async (plan: AdmissionPlan) => ({
        refusedBy: null,
        verdicts: {
            minute: { allowed: true, limit: plan.minute.limit, remaining: 1, reset: 30 },
        },
    }));
    process.env.V1_ROUTE_RETIREMENTS = '["search","datasets"]';
    const names = [
        'SEARCH_API_BASE',
        'V2_GRAPH_ENABLED',
        'V2_SEARCH_ENABLED',
        'V2_VERSIONS_ENABLED',
    ];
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

    const catalogue = await legacySearch.GET(
        req('/api/legacy-search/search/catalogue?place=country%2FKEN', 'GET', headers),
        { params: Promise.resolve({ path: ['search', 'catalogue'] }) },
    );
    assert.equal(catalogue.status, 200);

    assert.equal(observations.status, 410);
    assert.equal((await observations.json()).code, 'snapshot_revoked');

    process.env.V2_SEARCH_ENABLED = 'true';
    process.env.V2_GRAPH_ENABLED = 'true';
    for (const [url, segments, method] of [
        ['/api/legacy-search/graph/nodes', ['graph', 'nodes'], 'POST'],
        [options, ['search', 'options'], 'POST'],
        ['/api/legacy-search/search/resolve', ['search', 'resolve'], 'POST'],
        ['/api/legacy-search/search/catalogue?place=country%2FKEN', ['search', 'catalogue'], 'GET'],
        [
            `/api/legacy-search/datasets/${dataset}/${version}/observations`,
            ['datasets', dataset, version, 'observations'],
            'GET',
        ],
    ] as const) {
        const answer = await legacySearch[method](req(url, method, headers), {
            params: Promise.resolve({ path: [...segments] }),
        });
        assert.equal(answer.status, 404);
        assert.equal((await answer.json()).code, 'not_found');
    }
    assert.deepEqual(calls, [
        'POST /api/search/options',
        `GET /api/datasets/${dataset}/${version}/observations`,
        `GET /api/datasets/${dataset}/${version}/files/${'c5'.repeat(32)}`,
        `GET /api/datasets/${dataset}/${version}/files/sha256:${'c5'.repeat(32)}`,
        'GET /api/search/catalogue',
    ]);
});
