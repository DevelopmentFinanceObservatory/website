/**
 * GET /api/version-download/<spec>/<cv> counts the click before it reads the
 * version, so its 400, 404, 410 and 502 refusals carry the tier for the request
 * log, which removes the header before the response reaches the client.
 */
import '../../test/serverModules.ts';

import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import test from 'node:test';

import type { AdmissionPlan } from '../../proxy/limitCounter.ts';

import type { NextRequest } from 'next/server';

const { GET } = await import('../../../app/api/version-download/[spec]/[cv]/route.ts');
const { accessDeps } = await import('../../proxy/forward.ts');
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

        if (url.startsWith('http://apis.test/api/datasets/spec_gone/')) {
            return Promise.resolve(new Response(null, { status: 404 }));
        }

        if (url.startsWith('http://apis.test/api/datasets/spec_revoked/')) {
            return Promise.resolve(Response.json({ code: 'snapshot_revoked' }, { status: 410 }));
        }

        if (url.startsWith('http://apis.test/')) {
            return Promise.resolve(new Response('not json', { status: 200 }));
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

for (const [shape, digest, resolveArtifact] of [
    ['a prefixed digest', 'sha256:abc123', true],
    ['an encoded prefix', 'sha256%3Aabc123', true],
    ['a bare 64-digit digest', 'a1'.repeat(32), true],
    ['a short bare digest', 'abc123', false],
] as const) {
    test(`a stored download checks the exact artifact for ${shape}`, async (t) => {
        t.mock.method(accessDeps, 'visitorLimits', () => false);
        t.mock.method(accessDeps, 'admit', async (plan: AdmissionPlan) => ({
            refusedBy: null,
            verdicts: {
                minute: { allowed: true, limit: plan.minute.limit, remaining: 1, reset: 30 },
            },
        }));
        const base = process.env.SEARCH_API_BASE;
        const retirements = process.env.V1_ROUTE_RETIREMENTS;
        const manifest = '/api/datasets/spec_1/cv_1';
        const artifact = `${manifest}/files/${digest}`;
        const signed = 'https://storage.googleapis.com/fixtures/file.csv?signature=test';
        const calls: string[] = [];
        let revoked = false;

        process.env.SEARCH_API_BASE = 'http://apis.test';
        delete process.env.V1_ROUTE_RETIREMENTS;
        t.after(() => {
            if (base === undefined) delete process.env.SEARCH_API_BASE;
            else process.env.SEARCH_API_BASE = base;
            if (retirements === undefined) delete process.env.V1_ROUTE_RETIREMENTS;
            else process.env.V1_ROUTE_RETIREMENTS = retirements;
        });
        t.mock.method(globalThis, 'fetch', async (input: string, init?: RequestInit) => {
            const { pathname } = new URL(input);
            calls.push(pathname);

            if (pathname === manifest) {
                return Response.json({
                    artifacts: [{ url: artifact, rendering: { format: 'csv' } }],
                });
            }

            assert.equal(pathname, artifact);
            assert.equal(init?.redirect, 'manual');

            return revoked
                ? Response.json({ code: 'snapshot_revoked' }, { status: 410 })
                : new Response(null, { status: 302, headers: { Location: signed } });
        });
        const download = () =>
            GET(new Request('http://site.test/api/version-download/spec_1/cv_1') as NextRequest, {
                params: Promise.resolve({ spec: 'spec_1', cv: 'cv_1' }),
            });

        const current = await download();
        assert.equal(current.status, 302);
        assert.equal(current.headers.get('location'), artifact);

        process.env.V1_ROUTE_RETIREMENTS = '["datasets"]';
        const retired = await download();
        assert.equal(retired.status, 302);
        if (!resolveArtifact) {
            assert.equal(retired.headers.get('location'), artifact);
            assert.deepEqual(calls, [manifest, manifest]);
            return;
        }

        assert.equal(retired.headers.get('location'), signed);

        revoked = true;
        const withdrawn = await download();
        assert.equal(withdrawn.status, 410);
        assert.equal(withdrawn.headers.get('location'), null);
        assert.equal((await withdrawn.json()).code, 'version_withdrawn');
        assert.deepEqual(calls, [manifest, manifest, artifact, manifest, artifact]);
    });
}
