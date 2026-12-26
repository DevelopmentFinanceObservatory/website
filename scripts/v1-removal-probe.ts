import assert from 'node:assert/strict';
import { mock } from 'node:test';
import type { NextRequest as RouteRequest } from 'next/server';

import '../src/lib/test/serverModules.ts';
import type { AdmissionPlan } from '../src/lib/proxy/limitCounter.ts';

const phase = process.argv[2];
assert.ok(phase === 'baseline' || phase === 'retired');
const { NextRequest } = await import('next/server.js');
const { accessDeps } = await import('../src/lib/proxy/forward.ts');
const { datasetDocuments, graph, originalCardRows } =
    await import('../src/lib/proxy/legacyPublicRoutes.ts');
const catchAll = await import('../src/app/api/v1/[[...path]]/route.ts');
const playground = await import('../src/app/api/docs/playground/route.ts');
const { legacySearch } = await import('../src/lib/search/legacySearchComposition.ts');
const legacySearchProxy = await import('../src/app/api/legacy-search/[...path]/route.ts');
const { POST: createShare } = await import('../src/app/api/share/route.ts');
const dataset = `spec_${'a'.repeat(32)}`;
const version = `cv_${'b'.repeat(32)}`;
const selected = `/api/v1/datasets/${dataset}/${version}`;
const destination = `/v2/datasets/${dataset}/versions/${version}`;
const ctx = { params: Promise.resolve({ path: [dataset, version] }) };
const card = 'cmp_00000000000000000000000002';
const cardRows = `/api/presentation/components/${card}/revisions/3/data?format=csv`;
const cardCtx = { params: Promise.resolve({ id: card, revision: '3' }) };
const origin = 'https://developmentfinance.org';
const request = (path: string, init?: ConstructorParameters<typeof NextRequest>[1]) =>
    new NextRequest(`${origin}${path}`, init);

const calls: string[] = [];
const graphReply = { generation: 'test-graph' };
const retirements = ['datasets', 'graph', 'search', 'components', 'share-slots', 'share-writes'];
mock.method(accessDeps, 'visitorLimits', () => false);
mock.method(accessDeps, 'admit', async (plan: AdmissionPlan) => ({
    refusedBy: null,
    verdicts: { minute: { allowed: true, limit: plan.minute.limit, remaining: 1, reset: 30 } },
}));
mock.method(globalThis, 'fetch', async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    calls.push(`${init?.method} ${url.href}`);

    return Response.json(
        url.pathname.startsWith('/api/graph/') ? graphReply : { content_version: version },
    );
});

if (phase === 'baseline') {
    delete process.env.V1_ROUTE_RETIREMENTS;
    assert.equal(typeof legacySearch.writeShare, 'function');
    const normal = await datasetDocuments.GET(request(selected), ctx);
    assert.equal(normal.status, 200);
    assert.deepEqual(await normal.json(), { content_version: version });
    assert.deepEqual(calls.splice(0), [`GET https://apis.test/api/datasets/${dataset}/${version}`]);
    const exported = await originalCardRows.GET(request(cardRows), cardCtx);
    assert.equal(exported.status, 200);
    assert.deepEqual(calls.splice(0), [`GET https://apis.test${cardRows}`]);
} else {
    assert.equal(legacySearch.writeShare, null);
    assert.equal(await legacySearch.loadEditor(), null);
}

process.env.V1_ROUTE_RETIREMENTS = JSON.stringify(retirements);
const handler =
    phase === 'baseline' ? (input: RouteRequest) => datasetDocuments.GET(input, ctx) : catchAll.GET;

for (const path of [selected, selected.replace('/api/v1/', '/api/')]) {
    const moved = await handler(request(path));
    assert.equal(moved.status, 308);
    assert.equal(moved.headers.get('location'), destination);

    const gone = await handler(request(`${path}?format=csv`));
    assert.equal(gone.status, 410);
    assert.equal(gone.headers.get('cache-control'), 'no-store');
    const { code, next } = await gone.json();
    assert.equal(code, 'route_removed');
    assert.deepEqual(next, [{ method: 'GET', href: destination }]);
}
if (phase === 'retired') {
    const fromPlayground = await datasetDocuments.GET(request(`${selected}?format=csv`), ctx);
    assert.equal(fromPlayground.status, 410);
    assert.equal((await fromPlayground.json()).code, 'route_removed');
}
const retiredRows = await originalCardRows.GET(request(cardRows), cardCtx);
assert.equal(retiredRows.status, 410);
assert.deepEqual(await retiredRows.json().then(({ code, next }) => ({ code, next })), {
    code: 'route_removed',
    next: [{ method: 'GET', href: `/v2/components/${card}?revision=3` }],
});
assert.deepEqual(calls, [], 'Retired routes must not fetch upstream');
const graphReads = [
    'schema',
    'schema/terms',
    'schema/terms/un_system',
    'schema/usage',
    'schema/usage/base',
    'schema/usage/un_system',
    'schema/search?q=Kenya',
    'schema/node/country/KEN',
];
const graphRequests: { method: 'GET' | 'POST'; path: string; body?: string }[] = [
    ...graphReads.map((path) => ({ method: 'GET' as const, path })),
    { method: 'POST', path: 'schema/check', body: JSON.stringify({ rows: [] }) },
];

for (const prefix of ['/api/graph', '/api/v1/graph']) {
    for (const { method, path, body } of graphRequests) {
        const input = request(`${prefix}/${path}`, {
            method,
            ...(body && { body, headers: { 'content-type': 'application/json' } }),
        });
        const segments = input.nextUrl.pathname.slice(prefix.length + 1).split('/');
        const reply = await graph[method](input, { params: Promise.resolve({ path: segments }) });
        if (phase === 'baseline') {
            assert.equal(reply.status, 200, `${phase} ${method} ${prefix}/${path}`);
            assert.deepEqual(await reply.json(), graphReply);
            assert.deepEqual(calls.splice(0), [`${method} https://apis.test/api/graph/${path}`]);
        } else {
            assert.equal(reply.status, 404, `${phase} ${method} ${prefix}/${path}`);
            assert.equal((await reply.json()).code, 'not_found');
            assert.deepEqual(calls, [], `${method} ${prefix}/${path} reached a deleted upstream`);
        }
    }

    const reply = await graph.GET(request(`${prefix}/documentation/dc/base/WDI`), {
        params: Promise.resolve({ path: ['documentation', 'dc', 'base', 'WDI'] }),
    });
    assert.equal(reply.status, 410);
    assert.deepEqual(await reply.json().then(({ code, next }) => ({ code, next })), {
        code: 'route_removed',
        next: [{ method: 'GET', href: '/v2/graph/node/detail?id=dc%2Fbase%2FWDI' }],
    });
    assert.deepEqual(calls, [], 'Retired Graph routes must not fetch upstream');
}

process.env.DOCS_API_REFERENCE = 'on';
const fromPlayground = async (path: string) => {
    const target = new URLSearchParams({ url: `${origin}${path}` });

    return playground.POST(
        request(`/api/docs/playground?${target}`, {
            method: 'POST',
            headers: { host: new URL(origin).host, origin },
        }),
    );
};
const schema = await fromPlayground('/api/v1/graph/schema');

if (phase === 'baseline') {
    assert.equal(schema.status, 200, 'the served docs playground reads the Graph mirror');
    assert.deepEqual(await schema.json(), graphReply);
    assert.deepEqual(calls.splice(0), ['GET https://apis.test/api/graph/schema']);
} else {
    assert.equal(schema.status, 404, 'the stripped docs playground refuses an unlisted Graph path');
    assert.equal((await schema.json()).code, 'not_found');
    assert.deepEqual(calls, []);
}

const retiredDocs = await fromPlayground('/api/v1/graph/documentation/dc/base/WDI');
assert.equal(retiredDocs.status, 410);
assert.equal((await retiredDocs.json()).code, 'route_removed');
assert.deepEqual(calls, []);

// A prefixed public handler can disappear while a same-origin website alias still forwards
// upstream. Check the real adapter with the headers its browser clients send.
process.env.V2_VERSIONS_ENABLED = 'true';
process.env.V2_SEARCH_ENABLED = 'true';
process.env.V2_GRAPH_ENABLED = 'true';
process.env.V2_COMPONENTS_ENABLED = 'true';
for (const [method, path] of [
    ['GET', 'search/catalogue'],
    ['GET', `datasets/${dataset}/${version}/observations`],
    ['GET', `datasets/${dataset}/${version}/files/${'c'.repeat(64)}`],
    ['POST', 'search/resolve'],
    ['POST', 'graph/nodes'],
] as const) {
    const reply = await legacySearchProxy[method](
        request(`/api/legacy-search/${path}`, {
            method,
            headers: { 'sec-fetch-site': 'same-origin' },
        }),
        { params: Promise.resolve({ path: path.split('/') }) },
    );
    assert.deepEqual(
        calls,
        [],
        `The fully enabled website alias still reaches public v1 (${path})`,
    );
    assert.equal(reply.status, 404);
    assert.equal((await reply.json()).code, 'not_found');
}

const oldSearchShare = await createShare(
    request('/api/share', {
        method: 'POST',
        body: JSON.stringify({
            kind: 'search',
            mode: 'live',
            query: 'A prior search share',
            parts: [
                {
                    partIndex: 0,
                    variableText: null,
                    specId: dataset,
                    identity: {},
                    operations: [],
                    definition: {},
                },
            ],
        }),
    }),
);
assert.deepEqual(calls, [], 'The fully enabled share route requests v1 for an old search body');
assert.equal(oldSearchShare.status, 410);
assert.equal((await oldSearchShare.json()).code, 'route_removed');

console.log(`Checked ${phase} v1 route composition`);
