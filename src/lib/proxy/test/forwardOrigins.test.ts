/**
 * Publishable keys through the proxy's routes (src/lib/proxy/cors): the
 * gateway answers a preflight for a key header from any origin, a
 * `dfo_p_` key from a listed origin gets its origin echoed with the headers
 * the SDK reads, and from any other origin, or with no Origin, a readable 403
 * that spends no count. Secret keys and keyless calls keep the upstream's
 * own CORS. The Search, Graph, Presentation and Datasets routes all enforce.
 */
import '../../test/serverModules.ts';

import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import test, { mock } from 'node:test';

import type { NextRequest } from 'next/server';

import { signKey } from '../../auth/keyTag.ts';
import type { KeyVerdict, ValidKey } from '../keyVerifier.ts';

process.env.CALLER_HMAC_KEY = 'test-hmac-key';
process.env.DFO_CALLER_PRINCIPAL = 'test-principal';
process.env.TRUSTED_PROXY_HOPS = '0';
const SECRET = 'a-key-tag-secret-for-the-tests-0000';
process.env.API_KEY_TAG_SECRETS = SECRET;

const { forward, accessDeps } = await import('../forward.ts');
const { forwardDatasets } = await import('../datasetReads.ts');
const { NextRequest: NextRequestClass } = await import('next/server.js');
const Graph = await import('../../../app/api/v1/graph/[...path]/route.ts');
const Shares = await import('../../../app/api/v1/presentation/shares/[[...path]]/route.ts');

const PUBLISHABLE_KEY = signKey(`dfo_p_${'p'.repeat(32)}`, [SECRET]);
const SECRET_KEY = signKey(`dfo_k_${'k'.repeat(32)}`, [SECRET]);
const PAGE = 'https://charts.example.org';
const FOREIGN = 'https://elsewhere.example.com';
const DFO = 'https://developmentfinance.org';

const SECRET_VALID: ValidKey = {
    kind: 'valid',
    keyId: 'key-k',
    accountId: 'acct-1',
    rateLimit: null,
    accountDailyLimit: null,
    dailyLimit: null,
    expiresAt: null,
    keyKind: 'secret',
    allowedOrigins: [],
};
const PUBLISHABLE_VALID: ValidKey = {
    ...SECRET_VALID,
    keyId: 'key-p',
    keyKind: 'publishable',
    allowedOrigins: [PAGE],
};

// The notices dfo-apis sends that the SDK reads from any answer.
const NOTICES = {
    deprecation: '@1767225600',
    sunset: 'Thu, 31 Dec 2026 23:59:59 GMT',
    'x-dfo-warning': 'ref_digest_changed',
    'x-dfo-content-version': 'cv_1',
};

// The calls the upstream saw, as `METHOD path`.
const seen: string[] = [];

// dfo-apis as these tests need it: Graph and Presentation answer CORS
// themselves, a preflight with `*` and a read with `*` and credentials;
// Search answers 405 to OPTIONS; anything else is a 200 with an ETag.
const answer = (req: IncomingMessage) => {
    const path = req.url ?? '';
    const ownCors = path.startsWith('/api/graph/') || path.startsWith('/api/presentation/');

    if (req.method === 'OPTIONS') {
        return ownCors
            ? {
                  status: 200,
                  headers: {
                      'access-control-allow-origin': '*',
                      'access-control-allow-methods': 'GET',
                      'access-control-allow-headers': 'If-None-Match',
                      vary: 'Origin',
                  },
              }
            : { status: 405, headers: { allow: 'GET, POST' } };
    }

    return {
        status: 200,
        headers: {
            'content-type': 'application/json',
            etag: '"e1"',
            ...NOTICES,
            ...(ownCors
                ? {
                      'access-control-allow-origin': '*',
                      'access-control-allow-credentials': 'true',
                      'access-control-expose-headers': 'ETag',
                      vary: 'Origin',
                  }
                : {}),
        },
    };
};

const upstream = createServer((req, res) => {
    seen.push(`${req.method} ${req.url}`);

    const { status, headers } = answer(req);

    res.writeHead(status, headers).end(status === 200 && req.method !== 'OPTIONS' ? '{}' : '');
});

upstream.listen(0, '127.0.0.1');
await once(upstream, 'listening');
test.after(() => {
    upstream.closeAllConnections();
    upstream.close();
});

const base = `http://127.0.0.1:${(upstream.address() as AddressInfo).port}`;

process.env.SEARCH_API_BASE = base;

// The counts each call took, by kind, and the lines logged.
const counts: string[] = [];
const lines: Record<string, unknown>[] = [];
const original = { ...accessDeps };

const fresh = () => {
    mock.restoreAll();
    lines.length = 0;
    mock.method(console, 'log', (line: string) => lines.push(JSON.parse(line)));
    seen.length = 0;
    counts.length = 0;
    Object.assign(accessDeps, original);
    delete process.env.API_KEYS_ENABLED;

    const allowed = { allowed: true, limit: 600, remaining: 599, reset: 30 };

    accessDeps.verifier = {
        cacheSize: () => 0,
        cachedValid: async () => undefined,
        verify: async (key): Promise<KeyVerdict> =>
            key === PUBLISHABLE_KEY
                ? PUBLISHABLE_VALID
                : key === SECRET_KEY
                  ? SECRET_VALID
                  : { kind: 'invalid' },
    };
    accessDeps.visitorLimits = () => false;
    accessDeps.admit = async ({ minute }) => {
        counts.push(`admit:${minute.key}`);

        return { refusedBy: null, verdicts: { minute: allowed } };
    };
    accessDeps.hitAddress = async (surface) => {
        counts.push(`address:${surface}`);

        return allowed;
    };
    accessDeps.hitAccount = async (surface, accountId) => {
        counts.push(`account:${surface}:${accountId}`);

        return allowed;
    };
    accessDeps.hitDaily = async (counterKey) => {
        counts.push(`daily:${counterKey}`);

        return allowed;
    };
};

// `server` leaves off the Sec-Fetch-Mode a browser sets on a call with an Origin.
type Call = { method?: string; headers?: Record<string, string>; server?: boolean };

const request = (path: string, { method = 'GET', headers = {}, server = false }: Call) =>
    new NextRequestClass(`http://site.test/api/v1${path}`, {
        method,
        headers: {
            'x-forwarded-for': '203.0.113.7',
            ...('origin' in headers && !server ? { 'sec-fetch-mode': 'cors' } : {}),
            ...headers,
        },
    });

// The Search route's forward, without the route's account line.
const search = (path: string, call: Call = {}): Promise<Response> =>
    forward(request(`/search${path}`, call) as NextRequest, {
        surface: 'api',
        target: `${base}/api/search${path}`,
        unreachable: 'unreachable',
    });

const graph = (path: string, call: Call = {}): Promise<Response> => {
    const method = call.method ?? 'GET';
    const handler = { GET: Graph.GET, POST: Graph.POST, OPTIONS: Graph.OPTIONS }[method]!;

    return handler(request(`/graph${path}`, call), {
        params: Promise.resolve({ path: path.split('/').slice(1) }),
    });
};

const shares = (path: string, call: Call = {}): Promise<Response> => {
    const method = call.method ?? 'GET';
    const handler = { GET: Shares.GET, OPTIONS: Shares.OPTIONS }[method]!;

    return handler(request(`/presentation/shares${path}`, call), {
        params: Promise.resolve({ path: path.split('/').slice(1) }),
    });
};

const datasets = (rest: string, call: Call = {}): Promise<Response> =>
    forwardDatasets(request(`/datasets/${rest}`, call) as NextRequest, {
        segments: rest.split('/'),
        surface: 'datasets',
        target: `${base}/api/datasets/${rest}`,
        unreachable: 'unreachable',
    });

const ROUTES = { search, graph, shares } as const;

const preflight = (origin: string, requested: string): Call => ({
    method: 'OPTIONS',
    headers: {
        origin,
        'access-control-request-method': 'POST',
        'access-control-request-headers': requested,
    },
});

const vary = (res: Response): string[] =>
    (res.headers.get('vary') ?? '').split(',').map((name) => name.trim().toLowerCase());

for (const [name, route] of Object.entries(ROUTES)) {
    test(`${name}: a preflight for a key header from any origin is answered here; one without is not`, async () => {
        fresh();

        const keyed = await route('/x', preflight(FOREIGN, 'authorization, x-dfo-client'));

        assert.equal(keyed.status, 204);
        assert.equal(keyed.headers.get('access-control-allow-origin'), FOREIGN);
        assert.equal(keyed.headers.get('access-control-allow-methods'), 'GET, HEAD, POST');
        assert.equal(
            keyed.headers.get('access-control-allow-headers'),
            'Accept, Authorization, Content-Type, If-None-Match, X-API-Key, X-DFO-Client',
        );
        assert.equal(keyed.headers.get('access-control-allow-credentials'), null);
        assert.ok(vary(keyed).includes('origin'));
        assert.deepEqual(seen, []);
        // Counted and logged as any preflight is.
        assert.deepEqual(counts, ['address:preflight']);
        assert.deepEqual(
            lines.filter((line) => line.message === 'gateway.keyed_preflight').length,
            1,
        );

        // Without a key header the preflight goes upstream as it did, counted.
        const keyless = await route('/x', preflight(FOREIGN, 'x-dfo-client'));

        assert.equal(seen.length, 1);
        assert.deepEqual(counts, ['address:preflight', 'address:preflight']);
        assert.equal(
            keyless.headers.get('access-control-allow-origin'),
            name === 'search' ? null : '*',
        );
    });

    test(`${name}: a preflight for a write, or for the write token, is not answered here`, async () => {
        fresh();

        const write = preflight(FOREIGN, 'authorization');

        write.headers = { ...write.headers, 'access-control-request-method': 'PUT' };

        for (const call of [write, preflight(FOREIGN, 'authorization, x-dfo-write-token')]) {
            const res = await route('/x', call);

            assert.notEqual(res.headers.get('access-control-allow-origin'), FOREIGN);
        }

        assert.equal(seen.length, 2);
    });

    test(`${name}: a publishable key from a listed origin is served with its origin echoed; a secret key from a DFO origin or a server, and a keyless page, keep the upstream's CORS`, async () => {
        fresh();

        const res = await route('/x', {
            headers: { authorization: `Bearer ${PUBLISHABLE_KEY}`, origin: PAGE },
        });

        assert.equal(res.status, 200);
        assert.equal(res.headers.get('access-control-allow-origin'), PAGE);
        assert.equal(res.headers.get('access-control-allow-credentials'), null);
        assert.ok(vary(res).includes('origin'));
        assert.equal(res.headers.get('cache-control'), 'private, no-store');

        const exposed = (res.headers.get('access-control-expose-headers') ?? '')
            .split(',')
            .map((h) => h.trim().toLowerCase());

        for (const header of [
            'etag',
            'retry-after',
            'location',
            'deprecation',
            'sunset',
            'x-dfo-warning',
            'x-dfo-trace-id',
            'x-dfo-content-version',
            'x-ratelimit-remaining',
        ]) {
            assert.ok(exposed.includes(header), header);
        }

        assert.deepEqual(counts.slice(0, 1), ['account:api:acct-1']);

        const secret = await route('/x', {
            headers: { authorization: `Bearer ${SECRET_KEY}`, origin: DFO },
        });
        const keyless = await route('/x', { headers: { origin: PAGE } });
        const server = await route('/x', { headers: { authorization: `Bearer ${SECRET_KEY}` } });

        for (const other of [secret, keyless, server]) {
            assert.equal(other.status, 200);
            assert.equal(
                other.headers.get('access-control-allow-origin'),
                name === 'search' ? null : '*',
            );
        }
    });

    test(`${name}: a publishable key from another origin, or with none, is a 403 that spends no count`, async () => {
        fresh();

        const foreign = await route('/x', {
            headers: { authorization: `Bearer ${PUBLISHABLE_KEY}`, origin: FOREIGN },
        });

        assert.equal(foreign.status, 403);
        assert.equal(foreign.headers.get('access-control-allow-origin'), FOREIGN);
        assert.equal((await foreign.json()).code, 'origin_not_allowed');

        const bare = await route('/x', { headers: { 'x-api-key': PUBLISHABLE_KEY } });

        assert.equal(bare.status, 403);
        assert.equal(bare.headers.get('access-control-allow-origin'), null);
        assert.equal((await bare.json()).code, 'origin_not_allowed');

        assert.deepEqual(seen, []);
        assert.deepEqual(counts, []);
    });
}

test('datasets: a read with a publishable key from a listed origin is echoed; from another origin it is a 403', async () => {
    fresh();

    const read = 'spec_a/cv_b';
    const allowed = await datasets(read, {
        headers: { authorization: `Bearer ${PUBLISHABLE_KEY}`, origin: PAGE },
    });

    assert.equal(allowed.status, 200);
    assert.equal(allowed.headers.get('access-control-allow-origin'), PAGE);
    assert.match(allowed.headers.get('access-control-expose-headers') ?? '', /X-DFO-Warning/);
    assert.equal(allowed.headers.get('cache-control'), 'private, no-store');

    seen.length = 0;
    counts.length = 0;

    const refused = await datasets(read, {
        headers: { authorization: `Bearer ${PUBLISHABLE_KEY}`, origin: FOREIGN },
    });

    assert.equal(refused.status, 403);
    assert.equal(refused.headers.get('access-control-allow-origin'), FOREIGN);
    assert.deepEqual(seen, []);
    assert.deepEqual(counts, []);

    const preflighted = await datasets(read, {
        method: 'OPTIONS',
        headers: {
            origin: FOREIGN,
            'access-control-request-method': 'GET',
            'access-control-request-headers': 'authorization',
        },
    });

    assert.equal(preflighted.status, 204);
    assert.equal(preflighted.headers.get('access-control-allow-origin'), FOREIGN);
});

for (const [header, value] of Object.entries(NOTICES)) {
    test(`${header} reaches a secret-key caller and is exposed to a publishable-key page`, async () => {
        fresh();

        const secret = await search('/x', { headers: { authorization: `Bearer ${SECRET_KEY}` } });

        assert.equal(secret.headers.get(header), value);

        const page = await search('/x', {
            headers: { authorization: `Bearer ${PUBLISHABLE_KEY}`, origin: PAGE },
        });
        const exposed = (page.headers.get('access-control-expose-headers') ?? '')
            .split(',')
            .map((name) => name.trim().toLowerCase());

        assert.equal(page.headers.get(header), value);
        assert.ok(exposed.includes(header));
    });
}

for (const [name, route] of Object.entries(ROUTES)) {
    test(`${name}: a secret key, or another credential, from a foreign page is a 403 before any upstream call`, async () => {
        fresh();

        for (const headers of [
            { authorization: `Bearer ${SECRET_KEY}`, origin: FOREIGN },
            { 'x-api-key': SECRET_KEY, origin: FOREIGN },
            { authorization: 'Bearer some-other-token', origin: FOREIGN },
        ] as Record<string, string>[]) {
            const res = await route('/x', { headers });

            assert.equal(res.status, 403);
            assert.equal((await res.json()).code, 'origin_not_allowed');
            assert.equal(res.headers.get('access-control-allow-origin'), null);
        }

        assert.deepEqual(seen, []);
        assert.deepEqual(counts, []);
    });
}

test('graph: a secret key from a foreign page on a public path is a 403 with no CORS', async () => {
    fresh();

    const res = await graph('/variables', {
        headers: { authorization: `Bearer ${SECRET_KEY}`, origin: FOREIGN },
    });

    assert.equal(res.status, 403);
    assert.equal(res.headers.get('access-control-allow-origin'), null);
    assert.deepEqual(seen, []);
});

test("graph: with keys off, a foreign page's call with a key header gets no upstream CORS", async () => {
    fresh();
    process.env.API_KEYS_ENABLED = 'false';

    const keyed = await graph('/x', {
        headers: { authorization: `Bearer ${SECRET_KEY}`, origin: FOREIGN },
    });
    const keyless = await graph('/x', { headers: { origin: FOREIGN } });

    assert.equal(keyed.status, 200);
    assert.equal(keyed.headers.get('access-control-allow-origin'), null);
    assert.equal(keyed.headers.get('access-control-allow-credentials'), null);
    assert.equal(keyless.headers.get('access-control-allow-origin'), '*');
});

const storeDown = () => {
    accessDeps.verifier = {
        cacheSize: () => 0,
        cachedValid: async () => undefined,
        verify: async () => ({ kind: 'unavailable' }),
    };
};

for (const [name, route] of Object.entries({ ...ROUTES, datasets })) {
    test(`${name}: while the key store is down, a publishable-key call is a retryable refusal the page can read, run nowhere`, async () => {
        fresh();
        storeDown();

        const res = await route(name === 'datasets' ? 'spec_a/cv_b' : '/x', {
            headers: { authorization: `Bearer ${PUBLISHABLE_KEY}`, origin: PAGE },
        });
        const body = await res.json();

        assert.equal(res.status, 502);
        assert.equal(body.code, 'transient_unavailable');
        assert.equal(body.retryable, true);
        assert.equal(res.headers.get('access-control-allow-origin'), PAGE);
        assert.deepEqual(seen, []);
        assert.deepEqual(counts, []);
    });
}

for (const [name, route] of Object.entries({ graph, shares })) {
    test(`${name}: a foreign page's keyless preflight goes upstream, and one shaped for a secret key's writes gets no CORS here`, async () => {
        fresh();

        await route('/x', preflight(FOREIGN, 'if-none-match'));
        assert.deepEqual(seen, [
            'OPTIONS /api/' + (name === 'graph' ? 'graph' : 'presentation/shares') + '/x',
        ]);

        for (const requested of [
            'authorization, x-dfo-write-token',
            'x-api-key, x-dfo-write-token',
        ]) {
            const res = await route('/x', preflight(FOREIGN, requested));

            assert.notEqual(res.headers.get('access-control-allow-origin'), FOREIGN);
        }

        // The call such a preflight would clear is refused before it goes upstream.
        seen.length = 0;

        const call = await route('/x', {
            headers: { 'x-api-key': SECRET_KEY, 'x-dfo-write-token': 't', origin: FOREIGN },
        });

        assert.equal(call.status, 403);
        assert.deepEqual(seen, []);
    });
}

test('a forged publishable key from a foreign page is a 401 the page can read', async () => {
    fresh();

    const forged = signKey(`dfo_p_${'p'.repeat(32)}`, ['a-secret-that-is-not-one-of-ours-00']);
    const res = await search('/x', {
        headers: { authorization: `Bearer ${forged}`, origin: FOREIGN },
    });

    assert.equal(res.status, 401);
    assert.equal(res.headers.get('access-control-allow-origin'), FOREIGN);
    assert.equal((await res.json()).code, 'invalid_api_key');
    assert.deepEqual(counts, []);
});

test('the usage line of an origin refusal names the refused origin', async () => {
    fresh();

    await search('/x', {
        headers: { authorization: `Bearer ${PUBLISHABLE_KEY}`, origin: FOREIGN },
    });
    await search('/x', { headers: { authorization: `Bearer ${SECRET_KEY}`, origin: FOREIGN } });

    const refused = lines.filter((line) => line.outcome === 'origin_not_allowed');

    assert.deepEqual(
        refused.map((line) => line.origin),
        [FOREIGN, FOREIGN],
    );
});

test('datasets: a read refused CORS is logged; one labelled for a publishable key is not', async () => {
    fresh();

    const refusedLines = () => lines.filter((line) => line.message === 'gateway.cors_refused');

    await datasets('spec_a/cv_b', {
        headers: { authorization: `Bearer ${PUBLISHABLE_KEY}`, origin: PAGE },
    });
    assert.equal(refusedLines().length, 0);

    // With keys off the key is ignored, so the answer gets no CORS.
    process.env.API_KEYS_ENABLED = 'false';

    const unlabelled = await datasets('spec_a/cv_b', {
        headers: { authorization: `Bearer ${PUBLISHABLE_KEY}`, origin: PAGE },
    });

    assert.equal(unlabelled.headers.get('access-control-allow-origin'), null);
    assert.equal(refusedLines().length, 1);
});

test('a foreign Origin with a forged X-Forwarded-Host is still foreign', async () => {
    fresh();
    process.env.BETTER_AUTH_URL = 'https://site.test';

    try {
        const res = await search('/x', {
            headers: {
                authorization: `Bearer ${SECRET_KEY}`,
                origin: FOREIGN,
                host: 'elsewhere.example.com',
                'x-forwarded-host': 'elsewhere.example.com',
            },
        });

        assert.equal(res.status, 403);
        assert.deepEqual(seen, []);
    } finally {
        delete process.env.BETTER_AUTH_URL;
    }
});

test("a server that forwards a page's Origin with a secret key is served as before, with no CORS added", async () => {
    fresh();

    const res = await graph('/x', {
        headers: { authorization: `Bearer ${SECRET_KEY}`, origin: FOREIGN },
        server: true,
    });

    assert.equal(res.status, 200);
    assert.equal(res.headers.get('access-control-allow-origin'), '*');
    assert.deepEqual(counts.slice(0, 1), ['account:api:acct-1']);
});

for (const origin of [DFO, 'https://site.test']) {
    test(`a preflight for a key header from ${origin} goes upstream as before`, async () => {
        fresh();
        process.env.BETTER_AUTH_URL = 'https://site.test';

        try {
            const res = await graph('/x', preflight(origin, 'authorization'));

            assert.equal(res.headers.get('access-control-allow-origin'), '*');
            assert.deepEqual(seen, ['OPTIONS /api/graph/x']);
        } finally {
            delete process.env.BETTER_AUTH_URL;
        }
    });
}

test('datasets: a keyless read from a foreign page is no-store; one from a DFO page keeps its caching', async () => {
    fresh();

    const foreign = await datasets('spec_a/cv_b', { headers: { origin: FOREIGN } });
    const dfo = await datasets('spec_a/cv_b', { headers: { origin: DFO } });
    const keyed = await datasets('spec_a/cv_b', {
        headers: { authorization: `Bearer ${PUBLISHABLE_KEY}`, origin: PAGE },
    });

    assert.equal(foreign.headers.get('cache-control'), 'no-store');
    assert.equal(foreign.headers.get('cache-tag'), null);
    assert.equal(dfo.headers.get('cache-control'), 'public, max-age=60, s-maxage=300');
    assert.equal(keyed.headers.get('cache-control'), 'private, no-store');
});
