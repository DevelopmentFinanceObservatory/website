/**
 * The docs playground route (src/lib/proxy/playground) over a route table
 * that forwards as the /api/v1 routes do: a call to this site's /api/v1
 * reaches dfo-apis with `x-dfo-source: docs-playground`, counted on the
 * caller's own allowance; every other target is refused before anything is
 * counted or sent; and a direct call, whatever X-DFO-Source it sends, reaches
 * dfo-apis without one.
 */
import '../../test/serverModules.ts';

import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import test from 'node:test';

import type { NextRequest } from 'next/server';

import { placeCatalogueKenyaBody } from '../../search/test/fixtures/catalogue-bodies.ts';

import type { AdmissionPlan } from '../limitCounter.ts';

type Seen = { method?: string; url?: string; headers: Record<string, unknown>; body: string };

// dfo-apis: records each call it receives and answers 200.
const seen: Seen[] = [];
const upstream = createServer((req, res) => {
    let body = '';

    req.setEncoding('utf8');
    req.on('data', (chunk: string) => (body += chunk));
    req.on('end', () => {
        seen.push({ method: req.method, url: req.url, headers: req.headers, body });
        if (req.url?.startsWith('/v2/search/catalogue?')) {
            res.writeHead(200, {
                'content-type': 'application/json',
                'cache-control': 'public, max-age=0, must-revalidate, s-maxage=60',
            }).end(JSON.stringify(placeCatalogueKenyaBody));
        } else {
            res.writeHead(200, { 'content-type': 'application/json' }).end('{}');
        }
    });
});

upstream.listen(0, '127.0.0.1');
await once(upstream, 'listening');
test.after(() => {
    upstream.closeAllConnections();
    upstream.close();
});

const base = `http://127.0.0.1:${(upstream.address() as AddressInfo).port}`;

// caller.ts reads these at import; forward() reads SEARCH_API_BASE per call.
process.env.SEARCH_API_BASE = base;
process.env.CALLER_HMAC_KEY = 'test-key';
process.env.DFO_CALLER_PRINCIPAL = 'secret';
process.env.TRUSTED_PROXY_HOPS = '0';

const { accessDeps, forward } = await import('../forward.ts');
const { countVerdict } = await import('../limitCounter.ts');
const { playgroundCall } = await import('../playground.ts');

type Route = import('../playground.ts').PlaygroundRoute;

// The Search API's route as src/app/api/v1/search does it.
const search = (req: NextRequest, segments: string[]) =>
    forward(req, {
        surface: 'api',
        target: `${base}/api/search/${segments.join('/')}${new URL(req.url).search}`,
        unreachable: 'unreachable',
    });

// GET /codes/{code} as src/app/codes/[code] does it.
const codes = (req: NextRequest, segments: string[]) =>
    forward(req, {
        surface: 'api',
        target: `${base}/codes/${segments.join('/')}`,
        unreachable: 'unreachable',
    });

const ROUTES: Route[] = [
    { prefix: '/api/v1/search', segments: 'some', handlers: { GET: search, POST: search } },
    { prefix: '/codes', segments: 'some', handlers: { GET: codes } },
];

const SITE = 'https://site.test';
const CALLER = '203.0.113.7';

// The playground's POST for `target` sent with `method`.
const playground = (
    target: string,
    {
        method = 'GET',
        headers = {},
        body,
    }: { method?: string; headers?: Record<string, string>; body?: string } = {},
) =>
    playgroundCall(
        new Request(`${SITE}/api/docs/playground?${new URLSearchParams({ url: target, method })}`, {
            method: 'POST',
            headers: {
                host: 'site.test',
                'x-forwarded-for': CALLER,
                ...headers,
            },
            body,
        }),
        ROUTES,
        (url, init) => new Request(url, init) as NextRequest,
    );

// Counts every anonymous call it is asked to admit, and admits it unless `refuse`.
const counting = (refuse = false) => {
    const plans: AdmissionPlan[] = [];

    accessDeps.admit = async (plan) => {
        plans.push(plan);

        return {
            refusedBy: refuse ? 'minute' : null,
            verdicts: { minute: countVerdict(refuse ? 61 : 1, 60, 30) },
        };
    };

    return plans;
};

const original = accessDeps.admit;

test.afterEach(() => {
    accessDeps.admit = original;
    seen.length = 0;
});

test('a call to /api/v1 goes to dfo-apis with the source header, counted on the caller', async () => {
    const plans = counting();
    const res = await playground(`${SITE}/api/v1/search/resolve?stream=0`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-dfo-source': 'forged' },
        body: '{"question":"aid to Kenya"}',
    });

    assert.equal(res.status, 200);
    assert.equal(res.headers.get('x-ratelimit-remaining'), '59');
    assert.equal(seen.length, 1);
    assert.equal(seen[0]!.method, 'POST');
    assert.equal(seen[0]!.url, '/api/search/resolve?stream=0');
    assert.equal(seen[0]!.body, '{"question":"aid to Kenya"}');
    assert.equal(seen[0]!.headers['x-dfo-source'], 'docs-playground');
    assert.equal(plans.length, 1);
    assert.ok(plans[0]!.minute.key.includes(CALLER), plans[0]!.minute.key);
});

test('a call to /codes/{code} reaches its handler', async () => {
    counting();

    const res = await playground(`${SITE}/codes/rate_limited`);

    assert.equal(res.status, 200);
    assert.equal(seen.length, 1);
    assert.equal(seen[0]!.url, '/codes/rate_limited');
    assert.equal(seen[0]!.headers['x-dfo-source'], 'docs-playground');
});

test('the caller’s spent allowance refuses a playground call before dfo-apis sees it', async () => {
    counting(true);

    const res = await playground(`${SITE}/api/v1/search/catalogue`);

    assert.equal(res.status, 429);
    assert.equal(seen.length, 0);
});

test('a direct call reaches dfo-apis with no source, whatever it sends', async () => {
    counting();

    const res = await search(
        new Request(`${SITE}/api/v1/search/catalogue`, {
            headers: { 'x-forwarded-for': CALLER, 'x-dfo-source': 'docs-playground' },
        }) as NextRequest,
        ['catalogue'],
    );

    assert.equal(res.status, 200);
    assert.equal(seen[0]!.headers['x-dfo-source'], undefined);
});

test('every other target is refused, and nothing is counted or sent', async () => {
    const plans = counting();
    const refused: [string, Parameters<typeof playground>[1], number][] = [
        ['https://elsewhere.test/api/v1/search/catalogue', {}, 400],
        [`${SITE}/openapi.json`, {}, 400],
        [`${SITE}/codes`, {}, 400],
        [`${SITE}/api/v2/search/catalogue`, {}, 400],
        [`${SITE}/api/search/catalogue`, {}, 400],
        ['https://user:pass@site.test/api/v1/search/catalogue', {}, 400],
        ['ftp://site.test/api/v1/search/catalogue', {}, 400],
        ['/api/v1/search/catalogue', {}, 400],
        [`${SITE}/api/v1/search/catalogue`, { method: 'OPTIONS' }, 400],
        [`${SITE}/api/v1/search/catalogue`, { method: 'DELETE' }, 404],
        [`${SITE}/api/v1/studio/turn`, { method: 'POST' }, 404],
        [`${SITE}/api/v1/search`, {}, 404],
    ];

    for (const [target, options, status] of refused) {
        const res = await playground(target, options);
        const problem = (await res.json()) as { code: string };

        assert.equal(res.status, status, target);
        assert.equal(problem.code, status === 400 ? 'request_invalid' : 'not_found', target);
    }

    assert.equal(seen.length, 0);
    assert.equal(plans.length, 0);
});

test('the trial playground reaches v2 and refuses deleted v1 mirrors', async (t) => {
    const { POST } = await import('../../../app/api/docs/playground/route.ts');
    const { NextRequest: RequestClass } = await import('next/server.js');
    const reference = process.env.DOCS_API_REFERENCE;
    const versions = process.env.V2_VERSIONS_ENABLED;

    process.env.DOCS_API_REFERENCE = 'on';
    process.env.V2_VERSIONS_ENABLED = 'true';
    t.after(() => {
        if (reference === undefined) delete process.env.DOCS_API_REFERENCE;
        else process.env.DOCS_API_REFERENCE = reference;
        if (versions === undefined) delete process.env.V2_VERSIONS_ENABLED;
        else process.env.V2_VERSIONS_ENABLED = versions;
    });

    const ask = (path: string) =>
        POST(
            new RequestClass(
                `${SITE}/api/docs/playground?${new URLSearchParams({ url: `${SITE}${path}` })}`,
                { method: 'POST', headers: { origin: SITE, host: 'site.test' } },
            ),
        );
    const target = '/v2/search/catalogue?place=country%2FKEN';
    const current = await ask(target);
    const removed = await ask('/api/v1/search/catalogue');

    assert.equal(current.status, 200);
    assert.deepEqual(await current.json(), placeCatalogueKenyaBody);
    assert.equal(removed.status, 404);
    assert.equal((await removed.json()).code, 'not_found');
    assert.deepEqual(
        seen.map(({ method, url }) => [method, url]),
        [['GET', target]],
    );
    assert.equal(seen[0]?.headers['x-dfo-source'], 'docs-playground');
});
