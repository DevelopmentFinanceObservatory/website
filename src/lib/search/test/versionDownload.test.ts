/**
 * GET /api/version-download/<spec>/<cv> counts the click before it reads the
 * version, so its 400, 404, 410 and 502 refusals carry the tier for the request
 * log, which removes the header before the response reaches the client.
 */
import '../../test/serverModules.ts';

import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { registerHooks } from 'node:module';
import test from 'node:test';

import type { AdmissionPlan } from '../../proxy/limitCounter.ts';
import { problemBody, problemReply, versionFacts } from '../../test/contractBodies.ts';
import { contractExempt } from '../../test/contractReplies.ts';

import type { NextRequest } from 'next/server';

// The caller settings caller.ts reads at import.
process.env.CALLER_HMAC_KEY = 'caller-key';
process.env.DFO_CALLER_PRINCIPAL = 'principal-secret';

const { GET } = await import('../../../app/api/version-download/[spec]/[cv]/route.ts');
const { accessDeps } = await import('../../proxy/forward.ts');
const { gatewayDeps } = await import('../../proxy/v2.ts');
const { accountCaller } = await import('../../proxy/caller.ts');
const { registerRequestLogging } = await import('../../proxy/requestLog.ts');

test('version-download refusals after the count are logged with their tier, which no client sees', async (t) => {
    const original = { ...accessDeps };
    const base = process.env.SEARCH_API_BASE;

    process.env.SEARCH_API_BASE = 'http://apis.test';
    accessDeps.visitorLimits = () => false;
    accessDeps.admit = async (plan) => ({
        refusedBy: null,
        verdicts: {
            minute: { allowed: true, limit: plan.minute.limit, remaining: 1, reset: 30 },
        },
    });
    t.after(() => {
        Object.assign(accessDeps, original);

        if (base === undefined) {
            delete process.env.SEARCH_API_BASE;
        } else {
            process.env.SEARCH_API_BASE = base;
        }
    });

    const realFetch = globalThis.fetch;
    t.mock.method(globalThis, 'fetch', (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input instanceof Request ? input.url : input);

        // The version read, then the archive of files the API keeps.
        if (url.startsWith('http://apis.test/') && url.includes('/datasets/spec_gone/')) {
            return Promise.resolve(problemReply(404, 'version_unknown'));
        }

        if (url.startsWith('http://apis.test/v2/datasets/spec_revoked/')) {
            return Promise.resolve(problemReply(410, 'version_withdrawn'));
        }

        if (url.startsWith('http://apis.test/')) {
            return Promise.resolve(
                contractExempt(
                    new Response('not json', { status: 200 }),
                    'the route answers 502 for a body it cannot read',
                ),
            );
        }

        return realFetch(input, init);
    });

    const lines: { path: string; status: number; tier: unknown }[] = [];
    t.mock.method(console, 'log', (line: string) => lines.push(JSON.parse(line)));
    t.after(registerRequestLogging());

    // Writes the route's Response as Next's sendResponse does: each header
    // through appendHeader before the body.
    const server = createServer(async (request, response) => {
        const [, , , spec = '', cv = ''] = (request.url ?? '').split('/');
        const res = await GET(
            new Request(`http://site.test${request.url}`) as unknown as NextRequest,
            { params: Promise.resolve({ spec, cv }) },
        );

        response.statusCode = res.status;
        res.headers.forEach((value, name) => response.appendHeader(name, value));
        response.end(await res.text());
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => {
        server.closeAllConnections();
        server.close();
    });
    const address = server.address();
    assert.ok(address && typeof address === 'object');

    const paths = [
        '/api/version-download/not-a-spec/cv_1',
        '/api/version-download/spec_gone/cv_1',
        '/api/version-download/spec_revoked/cv_1',
        '/api/version-download/spec_bad/cv_1',
    ];
    const seen: { status: number; tier: string | null }[] = [];

    for (const path of paths) {
        const res = await fetch(`http://127.0.0.1:${address.port}${path}`);
        await res.text();
        seen.push({ status: res.status, tier: res.headers.get('x-dfo-limit-tier') });
    }

    while (lines.length < paths.length) {
        await new Promise((resolve) => setTimeout(resolve, 5));
    }

    assert.deepEqual(seen, [
        { status: 400, tier: null },
        { status: 404, tier: null },
        { status: 410, tier: null },
        { status: 502, tier: null },
    ]);
    assert.deepEqual(
        lines.map(({ path, status, tier }) => ({ path, status, tier })),
        paths.map((path, index) => ({
            path,
            status: [400, 404, 410, 502][index],
            tier: 'address',
        })),
    );
});

test('a stored link reads its exact version', async (t) => {
    const old = { ...process.env };
    process.env.SEARCH_API_BASE = 'http://apis.test';
    t.after(() => {
        process.env = old;
    });
    t.mock.method(accessDeps, 'visitorLimits', () => false);
    t.mock.method(accessDeps, 'admit', async (plan: AdmissionPlan) => ({
        refusedBy: null,
        verdicts: { minute: { allowed: true, limit: plan.minute.limit, remaining: 1, reset: 30 } },
    }));
    const calls: string[] = [];
    t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL) => {
        calls.push(String(input));
        return new Response(JSON.stringify(problemBody(404, 'not_found')), {
            status: 404,
            headers: { 'Content-Type': 'application/problem+json', 'Cache-Control': 'no-store' },
        });
    });
    const response = await GET(
        new Request('http://site.test/api/version-download/spec_1/cv_1') as NextRequest,
        {
            params: Promise.resolve({ spec: 'spec_1', cv: 'cv_1' }),
        },
    );
    assert.equal(response.status, 404);
    assert.deepEqual(calls, ['http://apis.test/v2/datasets/spec_1/versions/cv_1']);
});

test('a stored link redirects to its version file', async (t) => {
    const old = { ...process.env };
    process.env.SEARCH_API_BASE = 'http://apis.test';
    t.after(() => {
        process.env = old;
    });
    t.mock.method(accessDeps, 'visitorLimits', () => false);
    t.mock.method(accessDeps, 'admit', async (plan: AdmissionPlan) => ({
        refusedBy: null,
        verdicts: { minute: { allowed: true, limit: plan.minute.limit, remaining: 1, reset: 30 } },
    }));
    const spec = `spec_${'a'.repeat(32)}`;
    const cv = `cv_${'b'.repeat(32)}`;
    const versionPath = `/v2/datasets/${spec}/versions/${cv}`;
    const file = `${versionPath}/data?format=bundle`;
    const calls: string[] = [];
    t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const headers = new Headers(init?.headers);
        calls.push(url);
        assert.equal(headers.get('x-dfo-caller-principal'), 'principal-secret', url);
        assert.match(headers.get('x-dfo-caller') ?? '', /^ip:[0-9a-f]{32}$/, url);
        if (url.endsWith(versionPath))
            return Response.json(
                versionFacts({
                    id: cv,
                    dataset: spec,
                    files: { bundle: { href: file, state: 'stored' } },
                }),
                { headers: { 'cache-control': 'public, max-age=0, must-revalidate, s-maxage=60' } },
            );
        if (url.endsWith(file))
            return new Response(null, {
                status: 302,
                headers: {
                    location: 'https://storage.example/file.zip',
                    'cache-control': 'no-store',
                },
            });
        throw new Error(`unexpected ${url}`);
    });
    const response = await GET(
        new Request(`http://site.test/api/version-download/${spec}/${cv}`, {
            headers: { 'x-forwarded-for': '203.0.113.7' },
        }) as NextRequest,
        { params: Promise.resolve({ spec, cv }) },
    );
    assert.equal(response.status, 302);
    assert.equal(response.headers.get('location'), 'https://storage.example/file.zip');
    assert.deepEqual(calls, [`http://apis.test${versionPath}`, `http://apis.test${file}`]);
});

test("a stored link counts on the signed-in user's account, and keeps the API's refusal of them", async (t) => {
    const old = { ...process.env };
    process.env.SEARCH_API_BASE = 'http://apis.test';
    t.after(() => {
        process.env = old;
    });
    t.mock.method(accessDeps, 'visitorLimits', () => false);
    t.mock.method(accessDeps, 'admit', async (plan: AdmissionPlan) => ({
        refusedBy: null,
        verdicts: { minute: { allowed: true, limit: plan.minute.limit, remaining: 1, reset: 30 } },
    }));
    t.mock.method(gatewayDeps, 'sessionUser', async () => 'user_1');
    const callers: (string | null)[] = [];
    let refusal: () => Response;
    t.mock.method(globalThis, 'fetch', async (_input: RequestInfo | URL, init?: RequestInit) => {
        callers.push(new Headers(init?.headers).get('x-dfo-caller'));

        return refusal();
    });
    const get = async (cookie?: string) => {
        const response = await GET(
            new Request('http://site.test/api/version-download/spec_1/cv_1', {
                headers: { 'x-forwarded-for': '203.0.113.7', ...(cookie && { cookie }) },
            }) as NextRequest,
            { params: Promise.resolve({ spec: 'spec_1', cv: 'cv_1' }) },
        );
        const { code, cause, retryable } = await response.json();

        return [response.status, response.headers.get('retry-after'), code, cause, retryable];
    };

    refusal = () => problemReply(429, 'rate_limited', {}, { 'Retry-After': '17' });
    assert.deepEqual(await get('session=1'), [429, '17', 'rate_limited', undefined, true]);

    refusal = () =>
        contractExempt(
            problemReply(429, 'allowance_exhausted', {}, { 'Retry-After': '40000' }),
            'the file read refuses with this code, and the version read stands in for it',
        );
    assert.deepEqual(await get(), [429, '40000', 'allowance_exhausted', undefined, false]);

    refusal = () =>
        contractExempt(
            problemReply(401, 'unauthenticated', { cause: 'build_over_anonymous_cap' }),
            'only a build refuses with this cause, and the version read stands in for it',
        );
    assert.deepEqual(await get(), [
        401,
        null,
        'unauthenticated',
        'build_over_anonymous_cap',
        false,
    ]);

    assert.equal(callers[0], accountCaller('user_1'));
    assert.match(callers[1] ?? '', /^ip:/);
});

test("a share's download link counts on the signed-in user's account, and keeps the API's refusal of them", async (t) => {
    const old = { ...process.env };
    process.env.SEARCH_API_BASE = 'http://apis.test';
    t.after(() => {
        process.env = old;
    });
    t.mock.method(accessDeps, 'visitorLimits', () => false);
    t.mock.method(accessDeps, 'admit', async () => ({ refusedBy: null, verdicts: {} }));
    t.mock.method(gatewayDeps, 'sessionUser', async () => 'user_1');
    // The route reads share metadata inside a Next request scope.
    const hook = registerHooks({
        resolve: (specifier, context, nextResolve) =>
            specifier === 'next/headers'
                ? {
                      shortCircuit: true,
                      url: 'data:text/javascript,export const headers = async () => new Headers()',
                  }
                : nextResolve(specifier, context),
    });
    t.after(() => hook.deregister());

    const id = 'LiveS123';
    const spec = `spec_${'a'.repeat(32)}`;
    const callers: (string | null)[] = [];
    t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
        const { pathname } = new URL(String(input));

        if (pathname.endsWith(`/shares/${id}`)) {
            return Response.json(
                {
                    id,
                    kind: 'search',
                    mode: 'live',
                    title: 'Aid',
                    revision: 1,
                    slots: [],
                    created_at: '2026-10-25T00:00:00Z',
                    payload: { query: 'Aid', parts: [{ part_index: 0, spec_id: spec }] },
                },
                { headers: { 'cache-control': 'no-store' } },
            );
        }

        assert.equal(pathname, `/v2/datasets/${spec}/versions`);
        callers.push(new Headers(init?.headers).get('x-dfo-caller'));

        return problemReply(429, 'rate_limited', {}, { 'Retry-After': '17' });
    });

    const { NextRequest } = await import('next/server.js');
    const { GET: download } = await import('../../../app/s/[id]/download/route.ts');
    const response = await download(
        new NextRequest(`https://site.test/s/${id}/download`, {
            headers: { 'x-forwarded-for': '203.0.113.7', cookie: 'session=1' },
        }),
        { params: Promise.resolve({ id }) },
    );

    assert.deepEqual([response.status, response.headers.get('retry-after')], [429, '17']);
    assert.deepEqual(callers, [accountCaller('user_1')]);
});
