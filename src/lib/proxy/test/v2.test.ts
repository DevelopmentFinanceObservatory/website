/**
 * The `/v2/*` gateway (src/app/v2, src/lib/proxy/v2): closed while
 * V2_VERSIONS_ENABLED is off, and while it is on a 1:1 mirror of dfo-apis's
 * `/v2` through forward(), with its key check, its allowance by route group,
 * `Prefer`, `Origin` and `Content-Encoding` up, and the API's own `Location`,
 * `Cache-Tag` and CORS headers back.
 */
import '../../test/serverModules.ts';

import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer, type IncomingHttpHeaders } from 'node:http';
import type { AddressInfo } from 'node:net';
import test from 'node:test';

import { signKey } from '../../auth/keyTag.ts';

const SECRET = 'a-key-tag-secret-for-the-tests-0000';

process.env.CALLER_HMAC_KEY = 'test-hmac-key';
process.env.DFO_CALLER_PRINCIPAL = 'test-principal';
process.env.TRUSTED_PROXY_HOPS = '0';
process.env.API_KEY_TAG_SECRETS = SECRET;

const { accessDeps } = await import('../forward.ts');
const { NextRequest } = await import('next/server.js');
const V2 = await import('../../../app/v2/[[...path]]/route.ts');

// What the upstream saw of each call: method, path and headers. A test sets
// `upstreamHeaders` to add headers to the upstream's answer.
const seen: { method: string; url: string; headers: IncomingHttpHeaders }[] = [];
let upstreamHeaders: Record<string, string> = {};
const upstream = createServer((req, res) => {
    seen.push({ method: req.method ?? '', url: req.url ?? '', headers: req.headers });
    res.writeHead(202, {
        'content-type': 'application/json',
        location: '/v2/jobs/job_01J0000000000000000000000A',
        'retry-after': '3',
        'preference-applied': 'wait=25',
        'cache-tag': 'cv_0123456789abcdef0123456789abcdef',
        'access-control-allow-origin': 'https://site.test',
        ...upstreamHeaders,
    }).end('{"id":"job_01J0000000000000000000000A","status":"queued"}');
});

upstream.listen(0, '127.0.0.1');
await once(upstream, 'listening');
test.after(() => {
    upstream.closeAllConnections();
    upstream.close();
});

process.env.SEARCH_API_BASE = `http://127.0.0.1:${(upstream.address() as AddressInfo).port}`;

// The counts are fakes that record the surface of each count taken.
const counted: string[] = [];

accessDeps.visitorLimits = () => false;
accessDeps.admit = async ({ minute }) => {
    counted.push(minute.key.split(':')[0]!);

    return {
        refusedBy: null,
        verdicts: { minute: { allowed: true, limit: 300, remaining: 299, reset: 30 } },
    };
};
accessDeps.hitAddress = async (surface) => {
    counted.push(surface);

    return { allowed: true, limit: 300, remaining: 299, reset: 30 };
};

const call = (path: string, headers: Record<string, string> = {}, method = 'POST') =>
    V2.POST(
        new NextRequest(`http://site.test/v2${path}`, {
            method,
            headers: { 'x-forwarded-for': '203.0.113.7', ...headers },
            body: method === 'POST' ? '{}' : undefined,
        }),
        { params: Promise.resolve({ path: path.split('/').slice(1) }) },
    );

const fresh = (enabled: string | undefined) => {
    seen.length = 0;
    counted.length = 0;
    upstreamHeaders = {};

    if (enabled === undefined) {
        delete process.env.V2_VERSIONS_ENABLED;
    } else {
        process.env.V2_VERSIONS_ENABLED = enabled;
    }
};

test('/v2: with V2_VERSIONS_ENABLED unset or not exactly true, answers 404 and forwards nothing', async () => {
    for (const value of [undefined, '', 'false', '1', 'TRUE']) {
        fresh(value);

        const response = await call('/datasets/spec_a/versions');

        assert.equal(response.status, 404, String(value));
        assert.equal((await response.json()).code, 'not_found');
        assert.equal(seen.length, 0);
    }
});

test('/v2: on, a version request reaches dfo-apis /v2 with Prefer, and its 202 comes back as sent', async () => {
    fresh('true');

    const response = await call('/datasets/spec_a/versions', {
        'content-type': 'application/json',
        prefer: 'wait=25',
    });

    assert.equal(response.status, 202);
    assert.equal(response.headers.get('location'), '/v2/jobs/job_01J0000000000000000000000A');
    assert.equal(response.headers.get('retry-after'), '3');
    assert.equal(response.headers.get('preference-applied'), 'wait=25');
    assert.equal((await response.json()).status, 'queued');
    assert.deepEqual(
        seen.map(({ method, url }) => [method, url]),
        [['POST', '/v2/datasets/spec_a/versions']],
    );
    assert.equal(seen[0]!.headers['prefer'], 'wait=25');
    // Named as an /api/v1 call is, on the datasets allowance.
    assert.equal(seen[0]!.headers['x-dfo-caller-principal'], 'test-principal');
    assert.deepEqual(counted, ['datasets']);
});

test('/v2: on, a route outside datasets and jobs counts on the api allowance', async () => {
    fresh('true');

    await call('/search/resolve');

    assert.deepEqual(counted, ['api']);
});

test('/v2: on, a key with a forged tag is refused 401 and never forwarded', async () => {
    fresh('true');

    const forged = signKey(`dfo_k_${'k'.repeat(32)}`, ['a-secret-that-is-not-one-of-ours-00']);
    const response = await call('/datasets/spec_a/versions', {
        authorization: `Bearer ${forged}`,
    });

    assert.equal(response.status, 401);
    assert.equal(seen.length, 0);
});

test('/v2: on, a dot segment is refused before any upstream URL is built', async () => {
    fresh('true');

    const response = await call('/datasets/../../api/datasets');

    assert.equal(response.status, 400);
    assert.equal(seen.length, 0);
});

test('/v2: on, the Origin and Content-Encoding a POST checks go up, and Cache-Tag and CORS come back', async () => {
    fresh('true');

    const response = await call('/datasets/spec_a/versions', {
        'content-type': 'application/json',
        origin: 'https://site.test',
        'content-encoding': 'gzip',
    });

    assert.equal(seen[0]!.headers['origin'], 'https://site.test');
    assert.equal(seen[0]!.headers['content-encoding'], 'gzip');
    assert.equal(response.headers.get('cache-tag'), 'cv_0123456789abcdef0123456789abcdef');
    assert.equal(response.headers.get('access-control-allow-origin'), 'https://site.test');
});

// The `/v2` gateway's header table, row by row. A merge that drops a row, or
// adds one this table does not list, fails here.
const V2_HEADER_TABLE = {
    up: {
        'if-none-match': '"v1"',
        origin: 'https://site.test',
        'access-control-request-method': 'POST',
        'access-control-request-headers': 'content-type',
        prefer: 'wait=25',
        'content-encoding': 'identity',
    },
    down: {
        etag: '"v1"',
        vary: 'Origin',
        'access-control-allow-origin': 'https://site.test',
        'access-control-allow-methods': 'GET, POST',
        'access-control-allow-headers': 'content-type',
        'access-control-expose-headers': 'location',
        'access-control-max-age': '600',
        'preference-applied': 'wait=25',
        'content-location': '/v2/datasets/spec_a/versions/cv_a',
        link: '</v2/datasets/spec_a>; rel="up"',
        'cache-tag': 'cv_a',
    },
};

test('/v2: the gateway passes exactly this header table, and keeps its own X-RateLimit-*', async () => {
    const { V2_HEADERS } = await import('../v2.ts');

    assert.deepEqual(
        [...V2_HEADERS.request].toSorted(),
        Object.keys(V2_HEADER_TABLE.up).toSorted(),
    );
    assert.deepEqual(
        [...V2_HEADERS.response].toSorted(),
        Object.keys(V2_HEADER_TABLE.down).toSorted(),
    );

    fresh('true');
    upstreamHeaders = {
        ...V2_HEADER_TABLE.down,
        'x-ratelimit-limit': '5',
        'x-ratelimit-remaining': '4',
    };

    const response = await call('/datasets/spec_a/versions', V2_HEADER_TABLE.up);

    for (const [name, value] of Object.entries(V2_HEADER_TABLE.up)) {
        assert.equal(seen[0]!.headers[name], value, `up: ${name}`);
    }

    for (const [name, value] of Object.entries(V2_HEADER_TABLE.down)) {
        assert.equal(response.headers.get(name), value, `down: ${name}`);
    }

    // The gateway's own count (the fake allowance above), not dfo-apis's.
    assert.equal(response.headers.get('x-ratelimit-limit'), '300');
    assert.equal(response.headers.get('x-ratelimit-remaining'), '299');
});
