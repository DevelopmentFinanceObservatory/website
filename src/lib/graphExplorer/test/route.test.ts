import '../../test/serverModules.ts';

import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test, { type TestContext } from 'node:test';

import { problemBody } from '../../test/contractBodies.ts';
import { contractExempt } from '../../test/contractReplies.ts';
import { SERVICE_TOKEN, setEnv, withMetadata } from '../../test/siteProof.ts';
import { schemaBody } from './fixtures.ts';
import { asRecord } from '../../asRecord.ts';
import type { ReaderUser } from '../../auth/reader.ts';
import type { AdmissionPlan } from '../../proxy/limitCounter.ts';

const reader: { user: ReaderUser | null } = { user: null };
(globalThis as { graphExplorerRouteReader?: typeof reader }).graphExplorerRouteReader = reader;
registerHooks({
    resolve(specifier, context, nextResolve) {
        if (specifier === '@/lib/auth/session') {
            return {
                url: 'data:text/javascript,export const getUser = async () => globalThis.graphExplorerRouteReader.user;',
                shortCircuit: true,
            };
        }
        return nextResolve(specifier, context);
    },
});

process.env.GRAPH_EXPLORER_EMAIL_DOMAINS = 'team.test';

const { NextRequest } = await import('next/server.js');
const { GET, POST } = await import('../../../app/api/graph-explorer/[...path]/route.ts');
const { accessDeps } = await import('../../proxy/forward.ts');

const UPSTREAM = 'https://apis.test';
const request = (path: string, init?: ConstructorParameters<typeof NextRequest>[1]) => {
    const headers = new Headers(init?.headers);

    if (!headers.has('Sec-Fetch-Site')) headers.set('Sec-Fetch-Site', 'same-origin');

    return new NextRequest(`https://site.test/api/graph-explorer${path}`, { ...init, headers });
};
const context = (...path: string[]) => ({ params: Promise.resolve({ path }) });

const setGuard = (t: TestContext) => {
    reader.user = { email: 'explorer@team.test', emailVerified: true };
    setEnv(t, { SEARCH_API_BASE: UPSTREAM, K_SERVICE: 'website', CLOUD_RUN_JOB: undefined });
    t.mock.method(accessDeps, 'visitorLimits', () => false);
    t.mock.method(accessDeps, 'admit', async (plan: AdmissionPlan) => ({
        refusedBy: null,
        verdicts: {
            minute: { allowed: true, limit: plan.minute.limit, remaining: 1, reset: 30 },
        },
    }));
};

test('a schema read uses the private route and relays the exact conditional reply', async (t) => {
    setGuard(t);
    const calls: { url: string; tag: string | null; proof: string | null }[] = [];
    const body = '{"generation": "graph-current", "nodes": []}\n';
    const tag = '"graph-current"';

    t.mock.method(
        globalThis,
        'fetch',
        withMetadata(async (url, init = {}) => {
            const headers = new Headers(init.headers);
            calls.push({
                url: String(url),
                tag: headers.get('If-None-Match'),
                proof: headers.get('x-dfo-service-token'),
            });

            return headers.has('If-None-Match')
                ? new Response(null, {
                      status: 304,
                      headers: { ETag: tag, 'Cache-Control': 'no-store' },
                  })
                : new Response(body, {
                      headers: {
                          'Content-Type': 'application/json',
                          ETag: tag,
                          'Cache-Control': 'no-store',
                      },
                  });
        }),
    );

    const native = await GET(request('/schema'), context('schema'));
    assert.equal(native.status, 200);
    assert.equal(await native.text(), body);
    const current = await GET(
        request('/schema', { headers: { 'If-None-Match': tag } }),
        context('schema'),
    );
    assert.equal(current.status, 304);
    assert.equal(current.headers.get('etag'), tag);
    assert.equal(current.headers.get('cache-control'), 'private, no-store');
    assert.equal(await current.text(), '');
    assert.deepEqual(calls, [
        { url: `${UPSTREAM}/internal/graph/schema`, tag: null, proof: SERVICE_TOKEN },
        { url: `${UPSTREAM}/internal/graph/schema`, tag, proof: SERVICE_TOKEN },
    ]);
});

test('the node id and search query each reach only their own upstream parameter', async (t) => {
    setGuard(t);
    const calls: string[] = [];

    t.mock.method(
        globalThis,
        'fetch',
        withMetadata(async (input) => {
            const url = String(input);

            calls.push(url);

            const nodes = asRecord(schemaBody())?.nodes;
            assert.ok(Array.isArray(nodes));
            const centre = { ...nodes[0], ref: 'country/KEN' };
            const document = new URL(url).pathname.endsWith('/search')
                ? { query: 'Kenya aid', hits: [], unavailable: [] }
                : { generation: 'graph-current', centre, nodes: [], capped: [] };

            return Response.json(document, { headers: { 'Cache-Control': 'no-store' } });
        }),
    );

    const node = context('schema', 'node', 'country', 'KEN');

    assert.equal((await GET(request('/schema/node/country/KEN'), node)).status, 200);
    const bad = await GET(request('/schema/node/country/KEN?id=country%2FGHA'), node);
    assert.equal(bad.status, 400);
    assert.equal((await bad.json()).code, 'request_invalid');

    const query = 'q=Kenya%20aid&base=1&un=0';
    assert.equal(
        (await GET(request(`/schema/search?${query}`), context('schema', 'search'))).status,
        200,
    );

    assert.deepEqual(calls, [
        `${UPSTREAM}/internal/graph/schema/node?id=country%2FKEN`,
        `${UPSTREAM}/internal/graph/schema/search?${query}`,
    ]);
});

test('a schema check streams the same input and refusal without browser credentials', async (t) => {
    setGuard(t);
    const body = '{"rows":[{"invalid":"column"}]}\n';
    const refused =
        JSON.stringify(
            problemBody(400, 'request_invalid', { pointer: '/rows/0/invalid' }),
            null,
            2,
        ) + '\n';
    const credentials = [
        'Authorization',
        'Cookie',
        'X-Api-Key',
        'x-dfo-principal',
        'x-dfo-service-token',
    ];
    let checks = 0;
    t.mock.method(
        globalThis,
        'fetch',
        withMetadata(async (url, init = {}) => {
            checks += 1;
            assert.equal(url, `${UPSTREAM}/internal/graph/schema/check`);
            assert.equal(init.method, 'POST');
            assert.equal(init.redirect, 'manual');
            assert.equal(await new Response(init.body).text(), body);

            const headers = new Headers(init.headers);
            assert.equal(headers.get('x-dfo-service-token'), SERVICE_TOKEN);
            for (const name of credentials.filter((name) => name !== 'x-dfo-service-token')) {
                assert.equal(headers.has(name), false, name);
            }

            return new Response(refused, {
                status: 400,
                headers: {
                    'Content-Type': 'application/problem+json',
                    'Retry-After': '1',
                    'Cache-Control': 'no-store',
                },
            });
        }),
    );

    const response = await POST(
        request('/schema/check', {
            method: 'POST',
            body,
            headers: {
                'Content-Type': 'application/json',
                ...Object.fromEntries(credentials.map((name) => [name, 'caller-provided'])),
            },
        }),
        context('schema', 'check'),
    );

    assert.equal(checks, 1);
    assert.equal(response.status, 400);
    assert.equal(response.headers.get('content-type'), 'application/problem+json');
    assert.equal(response.headers.get('retry-after'), '1');
    assert.equal(await response.text(), refused);
});

test('the bridge refuses unknown paths, traversal, redirects and non-site requests', async (t) => {
    setGuard(t);
    const fetch = t.mock.method(
        globalThis,
        'fetch',
        withMetadata(async () =>
            contractExempt(
                new Response(null, {
                    status: 302,
                    headers: { Location: 'https://other.test/path' },
                }),
                'An upstream redirect is refused by the website bridge.',
            ),
        ),
    );

    assert.equal((await GET(request('/capabilities'), context('capabilities'))).status, 404);
    assert.equal(
        (await GET(request('/schema/usage/private'), context('schema', 'usage', 'private'))).status,
        404,
    );
    assert.equal(
        (await GET(request('/schema/node/%2E%2E'), context('schema', 'node', '..'))).status,
        400,
    );
    assert.equal(
        (await GET(request('/schema/node/a%2Fb'), context('schema', 'node', 'a/b'))).status,
        400,
    );
    assert.equal(
        (
            await GET(
                request('/schema', { headers: { 'Sec-Fetch-Site': 'cross-site' } }),
                context('schema'),
            )
        ).status,
        404,
    );
    assert.equal(
        (await POST(request('/schema', { method: 'POST' }), context('schema'))).status,
        404,
    );
    assert.equal(fetch.mock.callCount(), 0);

    const response = await GET(request('/schema'), context('schema'));

    assert.equal(response.status, 502);
    assert.equal(response.headers.get('location'), null);
});

test('the bridge uses the Explorer reader gate and never calls the API on a refusal', async (t) => {
    setGuard(t);
    const fetch = t.mock.method(
        globalThis,
        'fetch',
        async () => new Response(null, { status: 200 }),
    );

    for (const [user, status, code] of [
        [null, 401, 'unauthorized'],
        [{ email: 'explorer@team.test', emailVerified: false }, 403, 'forbidden'],
        [{ email: 'explorer@elsewhere.test', emailVerified: true }, 403, 'forbidden'],
    ] as const) {
        reader.user = user;
        const response = await GET(request('/schema'), context('schema'));

        assert.equal(response.status, status);
        assert.equal(response.headers.get('location'), null);
        assert.equal(response.headers.get('cache-control'), 'private, no-store');
        assert.equal((await response.json()).code, code);
    }

    assert.equal(fetch.mock.callCount(), 0);
});
