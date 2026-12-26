import assert from 'node:assert/strict';
import { mock } from 'node:test';
import type { NextRequest as RouteRequest } from 'next/server';

import '../src/lib/test/serverModules.ts';
import type { AdmissionPlan } from '../src/lib/proxy/limitCounter.ts';

const phase = process.argv[2];
assert.ok(phase === 'baseline' || phase === 'retired');
const { NextRequest } = await import('next/server.js');
const { accessDeps } = await import('../src/lib/proxy/forward.ts');
const { datasetDocuments } = await import('../src/lib/proxy/legacyPublicRoutes.ts');
const catchAll = await import('../src/app/api/v1/[[...path]]/route.ts');
const { legacySearch } = await import('../src/lib/search/legacySearchComposition.ts');
const dataset = `spec_${'a'.repeat(32)}`;
const version = `cv_${'b'.repeat(32)}`;
const selected = `/api/v1/datasets/${dataset}/${version}`;
const destination = `/v2/datasets/${dataset}/versions/${version}`;
const ctx = { params: Promise.resolve({ path: [dataset, version] }) };
const request = (path: string) => new NextRequest(`https://developmentfinance.org${path}`);

const calls: string[] = [];
mock.method(accessDeps, 'visitorLimits', () => false);
mock.method(accessDeps, 'admit', async (plan: AdmissionPlan) => ({
    refusedBy: null,
    verdicts: { minute: { allowed: true, limit: plan.minute.limit, remaining: 1, reset: 30 } },
}));
mock.method(globalThis, 'fetch', async (input: string | URL | Request) => {
    calls.push(String(input));
    return Response.json({ content_version: version });
});

if (phase === 'baseline') {
    delete process.env.V1_ROUTE_RETIREMENTS;
    assert.equal(typeof legacySearch.writeShare, 'function');
    const normal = await datasetDocuments.GET(request(selected), ctx);
    assert.equal(normal.status, 200);
    assert.deepEqual(await normal.json(), { content_version: version });
    assert.deepEqual(calls.splice(0), [`https://apis.test/api/datasets/${dataset}/${version}`]);
} else {
    assert.equal(legacySearch.writeShare, null);
    assert.equal(await legacySearch.loadEditor(), null);
}

process.env.V1_ROUTE_RETIREMENTS = '["datasets"]';
const handler =
    phase === 'baseline'
        ? (input: RouteRequest) => datasetDocuments.GET(input, ctx)
        : catchAll.GET;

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
assert.deepEqual(calls, [], 'Retired routes must not fetch upstream');
console.log(`Checked ${phase} v1 route composition`);
