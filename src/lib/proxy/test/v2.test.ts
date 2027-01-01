/**
 * The `/v2/*` gateway (src/app/v2, src/lib/proxy/v2): closed while
 * V2_VERSIONS_ENABLED is off, and while it is on a 1:1 mirror of dfo-apis's
 * `/v2` through forward(), with its key check and no count of the site's,
 * `Prefer`, `Origin` and `Content-Encoding` up, and the API's own `Location`,
 * `Cache-Tag`, CORS, 429 and quota headers back. Route 4's event stream comes
 * back as each event is sent, and the caller digest folds an IPv6 address to
 * its /56.
 */
import '../../test/serverModules.ts';

import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createHmac, generateKeyPairSync } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { createServer, type IncomingHttpHeaders, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import test from 'node:test';

import { signKey } from '../../auth/keyTag.ts';
import { generatedAnswer, sseFrame, answerEvents } from '../../search/v2/test/fixtures/streams.ts';
import { CACHE, COMPONENT_BASE, jobBody, problemBody } from '../../test/contractBodies.ts';
import { contractExempt } from '../../test/contractReplies.ts';

const SECRET = 'a-key-tag-secret-for-the-tests-0000';
const COMPONENT = 'comp_01J00000000000000000000001';
const QUEUED_JOB = jobBody({
    id: 'job_01J0000000000000000000000A',
    dataset: 'spec_0123456789abcdef0123456789abcdef',
    status: 'queued',
});
const CV = 'cv_0123456789abcdef0123456789abcdef';
// Where dfo-apis sends a cited version's reader.
const CITED = `/v2/datasets/spec_0123456789abcdef0123456789abcdef/versions/${CV}`;
const NOTE = { ...COMPONENT_BASE, id: COMPONENT, kind: 'note', text: 'Context' };

process.env.CALLER_HMAC_KEY = 'test-hmac-key';
process.env.DFO_CALLER_PRINCIPAL = 'test-principal';
process.env.TRUSTED_PROXY_HOPS = '0';
process.env.EXPORT_ID_HMAC_KEY = 'test-export-key';
process.env.API_KEY_TAG_SECRETS = SECRET;

const { accessDeps } = await import('../forward.ts');
const { gatewayDeps, V2_TIMEOUTS } = await import('../v2.ts');
const { exportDigest } = await import('../account.ts');
const { problem, v2ProblemOf } = await import('../problem.ts');
const { resolveStreamV2 } = await import('../../search/v2/stream.ts');
const { assertSchema } = await import('../../search/v2/test/runFixtures.ts');
const { NextRequest } = await import('next/server.js');
const V2 = await import('../../../app/v2/[[...path]]/route.ts');
const Citation = await import('../../../app/v/[cv]/route.ts');
const CitationData = await import('../../../app/v/[cv]/data/route.ts');

// Route 4's stream of a two-part answer. The upstream sends the first event,
// then holds the rest until a test calls `streamRest`.
const STREAMED = answerEvents(generatedAnswer('served-options.servedMulti.json')).map(sseFrame);
let streamRest: () => void = () => {};

const streamAnswer = (res: ServerResponse): void => {
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' });
    res.write(STREAMED[0]);
    streamRest = () => {
        for (const frame of STREAMED.slice(1)) {
            res.write(frame);
        }
        res.end();
    };
};

// dfo-apis's own 429 for a spent allowance.
const SPENT = {
    type: 'https://docs.developmentfinance.org/codes/rate_limited',
    title: 'Rate limited',
    status: 429,
    detail: 'This caller has spent its allowance.',
    code: 'rate_limited',
    action: 'retry',
    retry_after: 37,
};

// What the upstream saw of each call: method, path and headers. A test sets
// `upstreamHeaders` to add headers to the upstream's answer.
const seen: { method: string; url: string; headers: IncomingHttpHeaders }[] = [];
let upstreamHeaders: Record<string, string> = {};
const QUEUED_ELSEWHERE = new Set([
    '/v2/search/resolve',
    '/v2/graph/node',
    '/v2/components',
    '/v2/jobs/job_1',
]);
const upstream = createServer((req, res) => {
    seen.push({ method: req.method ?? '', url: req.url ?? '', headers: req.headers });

    if (req.url === '/v2/search/resolve' && req.headers.accept === 'text/event-stream') {
        streamAnswer(res);
        return;
    }

    if (req.url === '/v2/search/spent') {
        contractExempt(
            res,
            'a path dfo-apis does not route carries its own 429 through the gateway',
        );
        res.writeHead(429, {
            'content-type': 'application/problem+json',
            'cache-control': 'no-store',
            'retry-after': '37',
            'x-ratelimit-limit': '20',
            'x-ratelimit-remaining': '0',
            'x-ratelimit-reset': '37',
        }).end(JSON.stringify(SPENT));
        return;
    }

    if (req.url === '/v2/components/comp_01J00000000000000000000001') {
        const tag = '"c0ffee"';

        if (req.method === 'GET') {
            const json = Buffer.from(JSON.stringify(NOTE));
            const compressed = req.headers['accept-encoding'] !== 'identity';

            res.writeHead(200, {
                'content-type': 'application/json',
                'cache-control': 'public, max-age=60, s-maxage=86400, no-transform',
                etag: tag,
                ...(compressed ? { 'content-encoding': 'gzip' } : {}),
            }).end(compressed ? gzipSync(json) : json);
            return;
        }

        const validator = req.headers['if-match'];
        const status = validator === tag ? 200 : validator ? 412 : 428;

        if (status !== 200) {
            const code = status === 412 ? 'edit_conflict' : 'precondition_required';

            res.writeHead(status, {
                'content-type': 'application/problem+json',
                ...(status === 412
                    ? { 'cache-control': CACHE.componentWrite, etag: tag }
                    : { 'cache-control': CACHE.noStore }),
            }).end(JSON.stringify(problemBody(status, code)));
            return;
        }

        res.writeHead(status, {
            'content-type': 'application/json',
            'cache-control': CACHE.componentWrite,
            etag: '"c0ffee01"',
        }).end(JSON.stringify(req.method === 'DELETE' ? { ...NOTE, withdrawn: true } : NOTE));
        return;
    }

    if (req.url?.startsWith('/v/')) {
        const page = !req.url.includes('/data') && req.headers.accept === 'text/html';

        res.writeHead(page ? 200 : 303, {
            'cache-control': CACHE.short,
            vary: 'Accept',
            ...(page ? { 'content-type': 'text/html; charset=utf-8' } : { location: CITED }),
        }).end(page ? '<h1>A version</h1>' : undefined);
        return;
    }

    if (req.url === '/v2/datasets/spec_a/options') {
        res.writeHead(200, {
            'content-type': 'application/json',
            'cache-control': CACHE.short,
            ...upstreamHeaders,
        }).end('{"items":[],"partial":false}');
        return;
    }

    // The version request's queued job answers these routes too, to test what the gateway relays,
    // which no route's own shape bears on.
    if (QUEUED_ELSEWHERE.has(req.url ?? '')) {
        contractExempt(res, 'a queued job, which this route never answers');
    }

    res.writeHead(202, {
        'content-type': 'application/json',
        'cache-control': 'no-store',
        location: '/v2/jobs/job_01J0000000000000000000000A',
        'retry-after': '3',
        'preference-applied': 'wait=25',
        'cache-tag': 'cv_0123456789abcdef0123456789abcdef',
        'access-control-allow-origin': 'https://site.test',
        ...upstreamHeaders,
    }).end(JSON.stringify(QUEUED_JOB));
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
const hitAddress: typeof accessDeps.hitAddress = async (surface) => {
    counted.push(surface);

    return { allowed: true, limit: 300, remaining: 299, reset: 30 };
};
accessDeps.hitAddress = hitAddress;

const call = (path: string, headers: Record<string, string> = {}, method = 'POST') =>
    V2.POST(
        new NextRequest(`http://site.test/v2${path}`, {
            method,
            headers: { 'x-forwarded-for': '203.0.113.7', ...headers },
            body: method === 'POST' ? '{}' : undefined,
        }),
        { params: Promise.resolve({ path: path.split('/').slice(1) }) },
    );

const allowAll = accessDeps.admit;
// The cookie of each session read the gateway made.
const sessionReads: (string | null)[] = [];
// What the gateway left to run after each response.
const afterResponse: (() => Promise<void>)[] = [];

gatewayDeps.afterResponse = (task) => void afterResponse.push(task);

const fresh = (enabled: string | undefined) => {
    seen.length = 0;
    counted.length = 0;
    accessDeps.admit = allowAll;
    sessionReads.length = 0;
    afterResponse.length = 0;
    gatewayDeps.sessionUser = async (headers) => {
        sessionReads.push(headers.get('cookie'));

        return null;
    };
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

test('/v: a citation link answers the landing page or the redirect dfo-apis sends, while versions are on', async () => {
    const params = { params: Promise.resolve({ cv: CV }) };
    const cited = (path: string, accept: string) =>
        new NextRequest(`http://site.test${path}`, { headers: { accept } });

    fresh(undefined);
    assert.equal((await Citation.GET(cited(`/v/${CV}`, 'text/html'), params)).status, 404);
    assert.equal(seen.length, 0);

    fresh('true');

    const page = await Citation.GET(cited(`/v/${CV}`, 'text/html'), params);

    assert.equal(page.status, 200);
    assert.match(page.headers.get('content-type') ?? '', /^text\/html/);
    assert.match(page.headers.get('vary') ?? '', /Accept/);
    assert.equal(page.headers.get('set-cookie'), null);

    const facts = await Citation.GET(cited(`/v/${CV}`, 'application/json'), params);
    const data = await CitationData.GET(cited(`/v/${CV}/data?format=xlsx`, '*/*'), params);

    for (const answer of [facts, data]) {
        assert.equal(answer.status, 303);
        assert.equal(answer.headers.get('location'), CITED);
    }

    assert.deepEqual(
        seen.map(({ url }) => url),
        [`/v/${CV}`, `/v/${CV}`, `/v/${CV}/data?format=xlsx`],
    );
    // dfo-apis counts the call under the caller the site names.
    assert.equal(seen[0]!.headers['x-dfo-caller-principal'], 'test-principal');
    assert.deepEqual(counted, []);
});

test('v2 Graph can be enabled independently of version routes', async (t) => {
    fresh(undefined);
    process.env.V2_GRAPH_ENABLED = 'true';
    t.after(() => delete process.env.V2_GRAPH_ENABLED);

    await call('/graph/node', {}, 'GET');
    assert.equal(seen[0]?.url, '/v2/graph/node');
    assert.equal((await call('/datasets/spec_a/versions')).status, 404);
    assert.equal(seen.length, 1);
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
    // Named as an /api/v1 call is, and counted by dfo-apis alone.
    assert.equal(seen[0]!.headers['x-dfo-caller-principal'], 'test-principal');
    assert.deepEqual(counted, []);
});

test('/v2: on, the site counts no call on any route group, guest or not', async () => {
    fresh('true');
    accessDeps.admit = async () => assert.fail('the site counted a /v2 call');
    accessDeps.hitAddress = async () => assert.fail('the site counted a /v2 call');

    try {
        for (const path of ['/search/resolve', '/datasets/spec_a/versions', '/jobs/job_1']) {
            assert.equal((await call(path)).status, 202, path);
        }
    } finally {
        accessDeps.hitAddress = hitAddress;
    }

    assert.equal(seen.length, 3);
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

// A gateway that buffered would hold the first event until the upstream
// ended, which waits on streamRest, so the test would time out.
test(
    '/v2: on, a resolve stream reaches the client event by event, unbuffered',
    { timeout: 5000 },
    async () => {
        fresh('true');

        const response = await call('/search/resolve', {
            'content-type': 'application/json',
            accept: 'text/event-stream',
        });

        assert.equal(response.status, 200);
        assert.match(response.headers.get('content-type') ?? '', /^text\/event-stream/);
        assert.equal(seen[0]!.headers.accept, 'text/event-stream');

        const reader = response.body!.getReader();
        const decoder = new TextDecoder();

        // The first event arrives while the upstream still holds the rest.
        const first = await reader.read();
        assert.equal(decoder.decode(first.value), STREAMED[0]);

        streamRest();

        let rest = '';
        for (;;) {
            const { done, value } = await reader.read();
            if (done) {
                break;
            }
            rest += decoder.decode(value, { stream: true });
        }

        assert.equal(rest, STREAMED.slice(1).join(''));
        assert.deepEqual(counted, []);
    },
);

// The stream's total duration is capped, though events keep arriving.
test('/v2: a resolve stream that outlasts the total cap is cut', { timeout: 5000 }, async () => {
    fresh('true');
    const cap = V2_TIMEOUTS.streamMs;

    V2_TIMEOUTS.streamMs = 150;

    try {
        const response = await call('/search/resolve', {
            'content-type': 'application/json',
            accept: 'text/event-stream',
        });
        const reader = response.body!.getReader();

        assert.ok(!(await reader.read()).done);

        // The upstream holds the rest, so only the cap ends the read.
        const ended = await reader.read().then(
            ({ done }) => done,
            () => true,
        );

        assert.equal(ended, true);
    } finally {
        V2_TIMEOUTS.streamMs = cap;
        streamRest();
    }
});

const ipDigest = (preimage: string) =>
    `ip:${createHmac('sha256', 'test-hmac-key').update(preimage).digest('hex').slice(0, 32)}`;

// The x-dfo-caller digest of a `/v2` call: an IPv6 address folds to its /56,
// as dfo-apis keys a direct `/v2` caller. An IPv4 address is digested as itself.
for (const [address, preimage] of [
    ['2001:db8:1:2ff::1', '2001:db8:1:200::/56'],
    ['203.0.113.7', '203.0.113.7'],
    ['::ffff:203.0.113.7', '203.0.113.7'],
] as const) {
    test(`/v2: a call from ${address} names the caller by ${preimage}`, async () => {
        fresh('true');
        await call('/datasets/spec_a/versions', { 'x-forwarded-for': address });
        assert.equal(seen[0]!.headers['x-dfo-caller'], ipDigest(preimage));
    });
}

test('/v2: an address that is not an IP names no caller', async () => {
    fresh('true');
    await call('/datasets/spec_a/versions', { 'x-forwarded-for': 'not-an-address' });

    assert.equal(seen.length, 1);
    assert.equal(seen[0]!.headers['x-dfo-caller'], undefined);
    assert.equal(seen[0]!.headers['x-dfo-caller-principal'], 'test-principal');
});

const userDigest = (userId: string) =>
    `user:${createHmac('sha256', 'test-hmac-key').update(`user:${userId}`).digest('hex').slice(0, 32)}`;

test('/v2: a signed-in browser is named to dfo-apis by its account, a guest by its address', async () => {
    fresh('true');
    gatewayDeps.sessionUser = async (headers) => {
        sessionReads.push(headers.get('cookie'));

        return headers.get('cookie') === 'session=signed-in' ? 'user_1' : null;
    };

    await call('/search/resolve', { cookie: 'session=signed-in' });
    await call('/search/resolve', { cookie: 'session=guest' });
    await call('/search/resolve');

    assert.equal(seen[0]!.headers['x-dfo-caller'], userDigest('user_1'));
    assert.equal(seen[0]!.headers['x-dfo-caller-principal'], 'test-principal');
    assert.equal(seen[1]!.headers['x-dfo-caller'], ipDigest('203.0.113.7'));
    assert.equal(seen[2]!.headers['x-dfo-caller'], ipDigest('203.0.113.7'));
    // A call with no cookie reads no session.
    assert.deepEqual(sessionReads, ['session=signed-in', 'session=guest']);
});

test(
    '/v2: a session read that fails or stalls sends the call by its address',
    { timeout: 5000 },
    async () => {
        fresh('true');

        for (const sessionUser of [
            async () => {
                throw new Error('database down');
            },
            () => new Promise<string | null>(() => {}),
        ]) {
            seen.length = 0;
            gatewayDeps.sessionUser = sessionUser;

            const response = await call('/search/resolve', { cookie: 'session=signed-in' });

            assert.equal(response.status, 202);
            assert.equal(seen[0]!.headers['x-dfo-caller'], ipDigest('203.0.113.7'));
        }
    },
);

/** A gateway refusal's body, checked against the contract's Problem schema. */
const v2Problem = async (response: Response) => {
    const body = (await response.json()) as Record<string, unknown>;

    assertSchema('Problem', body);
    assert.equal(response.headers.get('content-type'), 'application/problem+json');

    return body;
};

test('/v2: every refusal the gateway makes is a v2 problem with its action', async () => {
    fresh(undefined);
    const closed = await call('/datasets/spec_a/versions');
    const { detail, trace_id: traceId, ...rest } = await v2Problem(closed);
    assert.deepEqual(rest, {
        type: 'https://developmentfinance.org/codes/not_found',
        title: 'Not found',
        status: 404,
        code: 'not_found',
        action: 'stop',
    });
    assert.equal(typeof detail, 'string');
    assert.equal(traceId, closed.headers.get('x-dfo-trace-id'));

    fresh('true');
    const dotted = await call('/datasets/../../api/datasets');
    const dot = await v2Problem(dotted);
    assert.deepEqual([dot.code, dot.action], ['request_invalid', 'fix']);

    const forged = signKey(`dfo_k_${'k'.repeat(32)}`, ['a-secret-that-is-not-one-of-ours-00']);
    const key = await v2Problem(
        await call('/datasets/spec_a/versions', { authorization: `Bearer ${forged}` }),
    );
    assert.deepEqual([key.code, key.action], ['invalid_api_key', 'fix']);
    assert.equal(seen.length, 0);

    // A page on any origin reads the refusal of a read, as it reads the API's.
    const read = await call('/datasets/../../api/datasets', {}, 'GET');

    assert.equal(read.headers.get('access-control-allow-origin'), '*');
    assert.match(read.headers.get('access-control-expose-headers') ?? '', /Retry-After/);
    assert.equal(dotted.headers.get('access-control-allow-origin'), null);

    // A code the registry has no entry for takes its action from `retryable`.
    for (const [retryable, action] of [
        [true, 'retry'],
        [false, 'stop'],
    ] as const) {
        const unlisted = await v2ProblemOf(
            problem({ status: 503, code: 'some_new_refusal', detail: 'No.', retryable }),
        );

        assert.equal((await unlisted.json()).action, action);
    }
});

// Every 401 the gateway makes itself, and the challenge the contract's
// WWW-Authenticate gives it: insufficient_scope on a component write by a
// caller without a token, invalid_token for a key that fails a check.
const INVALID_TOKEN = 'Bearer realm="dfo", error="invalid_token"';
const GATEWAY_401S: [
    name: string,
    path: string,
    headers: Record<string, string>,
    challenge: string,
][] = [
    [
        'a component create without a visitor token',
        '/components',
        {},
        'Bearer realm="dfo", error="insufficient_scope", scope="components"',
    ],
    [
        'a key with a forged tag',
        '/datasets/spec_a/versions',
        {
            authorization: `Bearer ${signKey(`dfo_k_${'k'.repeat(32)}`, ['a-secret-that-is-not-one-of-ours-00'])}`,
        },
        INVALID_TOKEN,
    ],
    [
        'a key past the length cap',
        '/search/resolve',
        { 'x-api-key': `dfo_k_${'x'.repeat(200)}` },
        INVALID_TOKEN,
    ],
    [
        'a key the verifier does not hold',
        '/search/resolve',
        { authorization: `Bearer ${signKey(`dfo_k_${'u'.repeat(32)}`, [SECRET])}` },
        INVALID_TOKEN,
    ],
];

test('/v2: every 401 the gateway makes carries the Bearer challenge the contract gives it', async (t) => {
    const verifier = accessDeps.verifier;

    t.after(() => {
        accessDeps.verifier = verifier;
    });
    accessDeps.verifier = {
        cacheSize: () => 0,
        cachedValid: async () => undefined,
        verify: async () => ({ kind: 'invalid' }),
    };

    for (const [name, path, headers, challenge] of GATEWAY_401S) {
        fresh('true');

        const response = await call(path, headers);

        assert.equal(response.status, 401, name);
        assert.equal(response.headers.get('www-authenticate'), challenge, name);
        assert.equal(seen.length, 0, name);
    }

    // A 401 problem that names no challenge, such as one a later refusal
    // adds, takes invalid_token on its way out of the gateway.
    const unnamed = await v2ProblemOf(
        problem({ status: 401, code: 'some_new_refusal', detail: 'No.', retryable: false }),
    );

    assert.equal(unnamed.headers.get('www-authenticate'), INVALID_TOKEN);
});

test('/v2: an unreachable API is a v2 upstream_error the client may retry', async () => {
    fresh('true');
    const base = process.env.SEARCH_API_BASE;
    process.env.SEARCH_API_BASE = 'http://127.0.0.1:9';

    try {
        const response = await call('/datasets/spec_a/versions', {}, 'GET');
        const body = await v2Problem(response);

        assert.equal(response.status, 502);
        assert.deepEqual([body.code, body.action], ['upstream_error', 'retry']);
        assert.equal(response.headers.get('retry-after'), String(body.retry_after));
        assert.equal(response.headers.get('cache-control'), 'no-store');
        assert.equal(response.headers.get('access-control-allow-origin'), '*');
    } finally {
        process.env.SEARCH_API_BASE = base;
    }
});

test("/v2: dfo-apis's 429 and quota headers reach the client as sent, which the page's answer stream reads", async () => {
    fresh('true');

    const response = await call('/search/spent', {
        'content-type': 'application/json',
        accept: 'text/event-stream',
    });

    assert.equal(response.status, 429);
    assert.equal(response.headers.get('retry-after'), '37');
    assert.deepEqual(
        ['limit', 'remaining', 'reset'].map((name) => response.headers.get(`x-ratelimit-${name}`)),
        ['20', '0', '37'],
    );
    assert.equal(response.headers.get('x-dfo-limit-tier'), null);
    assert.equal(seen.length, 1);

    const realFetch = globalThis.fetch;
    globalThis.fetch = (async () => response) as typeof fetch;

    try {
        const outcome = await resolveStreamV2({ question: 'ODA to Kenya' });

        assert.equal(outcome.kind, 'problem');
        assert.ok(outcome.kind === 'problem');
        assert.equal(outcome.status, 429);
        assert.equal(outcome.problem.code, 'rate_limited');
        assert.equal(outcome.problem.action, 'retry');
        assert.equal(outcome.problem.retry_after, 37);
        assertSchema('Problem', outcome.problem);
    } finally {
        globalThis.fetch = realFetch;
    }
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
        'if-match': '"read-before-edit"',
        'idempotency-key': 'A-caller_key-0123456789',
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
        'x-ratelimit-limit': '5',
        'x-ratelimit-remaining': '4',
        'x-ratelimit-reset': '30',
        'accept-post': 'application/json',
        'accept-patch': 'application/merge-patch+json',
        deprecation: '@1767225600',
        sunset: 'Fri, 31 Dec 2027 23:59:59 GMT',
    },
};

const KEY_A = `dfo_k_${'a'.repeat(46)}`;
const KEY_B = `dfo_k_${'b'.repeat(46)}`;
const BAD_CREDENTIALS: [
    name: string,
    headers: Record<string, string>,
    status: number,
    code: string,
    parameter?: string,
][] = [
    ['an X-API-Key that is no key', { 'x-api-key': 'not-a-key' }, 401, 'invalid_api_key'],
    ['a key without Bearer', { authorization: KEY_A }, 401, 'invalid_api_key'],
    ['a bearer that is no key', { authorization: 'Bearer e30.e30.sig' }, 401, 'unauthenticated'],
    [
        'a repeated X-API-Key',
        { 'x-api-key': `${KEY_A}, ${KEY_A}` },
        400,
        'request_invalid',
        'X-API-Key',
    ],
    [
        'an Authorization that a proxy joined from two',
        { authorization: 'Bearer one, Bearer two' },
        400,
        'request_invalid',
        'Authorization',
    ],
    [
        'two different keys',
        { authorization: `Bearer ${KEY_A}`, 'x-api-key': KEY_B },
        400,
        'request_invalid',
        'X-API-Key',
    ],
    [
        'a key beside another token',
        { authorization: 'Bearer e30.e30.sig', 'x-api-key': KEY_B },
        400,
        'request_invalid',
        'X-API-Key',
    ],
];

test('/v2: a bad credential is refused where the contract reads one, and ignored elsewhere', async () => {
    for (const [name, headers, status, code, parameter] of BAD_CREDENTIALS) {
        fresh('true');
        const refused = await call('/search/resolve', headers);
        const body = await refused.json();

        assert.deepEqual(
            [refused.status, body.code, body.parameter],
            [status, code, parameter],
            name,
        );
        assert.equal(seen.length, 0, name);

        await call('/datasets/spec_a', headers, 'GET');
        assert.equal(seen.length, 1, name);
        assert.equal(seen[0]!.headers['x-api-key'], undefined);
        assert.equal(seen[0]!.headers.authorization, undefined);
    }
});

test("/v2: the deployment's own Authorization is no credential of the caller's", async () => {
    for (const authorization of [
        'Basic dXNlcjpwYXNz',
        'Bearer e30.e30.SIGNATURE_REMOVED_BY_GOOGLE',
    ]) {
        fresh('true');
        await call('/search/resolve', { authorization });
        assert.equal(seen.length, 1);
        assert.equal(seen[0]!.headers.authorization, undefined);
    }
});

test('/v2: readsCredential follows x-reads-headers in the contract', async () => {
    const { readsCredential } = await import('../v2.ts');
    const { paths } = JSON.parse(
        readFileSync(
            new URL('../../search/v2/test/fixtures/contract-openapi.json', import.meta.url),
            'utf8',
        ),
    ) as { paths: Record<string, Record<string, { 'x-reads-headers'?: string[] }>> };
    let checked = 0;

    for (const [path, operations] of Object.entries(paths)) {
        // /v2/mcp has its own route on the site.
        if (!/^\/v2(?:\/|$)/.test(path) || path === '/v2/mcp') continue;

        for (const [method, operation] of Object.entries(operations)) {
            const reads = operation['x-reads-headers'];

            if (!reads) continue;

            checked += 1;
            assert.equal(
                readsCredential(method.toUpperCase(), path.slice('/v2'.length)),
                reads.includes('Authorization'),
                `${method} ${path}`,
            );
        }
    }

    assert.ok(checked > 10);
});

test('/v2: the gateway passes exactly this header table', async () => {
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
    await call('/datasets/spec_a/versions', V2_HEADER_TABLE.up);

    for (const [name, value] of Object.entries(V2_HEADER_TABLE.up)) {
        assert.equal(seen[0]!.headers[name], value, `up: ${name}`);
    }

    // An answer a cache may keep, so the gateway adds the credential headers to its Vary.
    upstreamHeaders = V2_HEADER_TABLE.down;

    const response = await call('/datasets/spec_a/options', {}, 'GET');
    const down = { ...V2_HEADER_TABLE.down, vary: 'Origin, Authorization, X-API-Key' };

    for (const [name, value] of Object.entries(down)) {
        assert.equal(response.headers.get(name), value, `down: ${name}`);
    }
});

test('/v2: a signed-in resolve writes one account line after its response, and no other call does', async (t) => {
    fresh('true');
    gatewayDeps.sessionUser = async (headers) =>
        headers.get('cookie') === 'session=signed-in' ? 'user_1' : null;
    const signedIn = { cookie: 'session=signed-in' };

    await call('/search/resolve', signedIn);
    await call('/search/resolve', { cookie: 'session=guest' });
    await call('/search/resolve');
    await call('/search/resolve', signedIn, 'OPTIONS');
    await call('/datasets/spec_a/versions', signedIn);

    const lines: unknown[] = [];
    t.mock.method(console, 'log', (line: string) => lines.push(JSON.parse(line)));
    await Promise.all(afterResponse.map((task) => task()));

    assert.deepEqual(lines, [
        {
            severity: 'INFO',
            message: 'account',
            caller: ipDigest('203.0.113.7'),
            user_hash: exportDigest('user_1', 'test-export-key'),
            path: '/v2/search/resolve',
        },
    ]);
});

test('/v2: a signed-in browser whose guest allowance is spent is sent on as its account', async () => {
    fresh('true');
    accessDeps.admit = async () => ({
        refusedBy: 'day',
        verdicts: {
            minute: { allowed: true, limit: 20, remaining: 19, reset: 37 },
            day: { allowed: false, limit: 50, remaining: 0, reset: 3600 },
        },
    });
    gatewayDeps.sessionUser = async () => 'user_1';

    const response = await call('/search/resolve', { cookie: 'session=signed-in' });

    assert.equal(response.status, 202);
    assert.equal(seen[0]!.headers['x-dfo-caller'], userDigest('user_1'));
});

test('/v2: a valid API key names its account over a signed-in session, which is never read', async () => {
    fresh('true');
    const verifier = accessDeps.verifier;
    const key = signKey(`dfo_k_${'v'.repeat(32)}`, [SECRET]);
    accessDeps.verifier = {
        cacheSize: () => 0,
        cachedValid: async () => undefined,
        verify: async () => ({
            kind: 'valid',
            keyId: 'key_1',
            accountId: 'account_key',
            rateLimit: null,
            accountDailyLimit: null,
            dailyLimit: null,
            expiresAt: null,
        }),
    };
    gatewayDeps.sessionUser = async () => assert.fail('the session was read');

    try {
        const response = await call('/search/resolve', {
            authorization: `Bearer ${key}`,
            cookie: 'session=signed-in',
        });

        assert.equal(response.status, 202);
        assert.equal(seen[0]!.headers['x-dfo-caller'], userDigest('account_key'));
        assert.equal(seen[0]!.headers.authorization, undefined);
        assert.deepEqual(counted, []);
    } finally {
        accessDeps.verifier = verifier;
    }
});

test('v2 relays the GET validator for PATCH and DELETE without content encoding changes', async () => {
    fresh('true');
    const read = await call(
        '/components/comp_01J00000000000000000000001',
        { 'accept-encoding': 'gzip' },
        'GET',
    );

    assert.equal(read.status, 200);
    assert.deepEqual(await read.json(), NOTE);
    assert.equal(seen[0]?.headers['accept-encoding'], 'identity');
    assert.match(read.headers.get('cache-control') ?? '', /\bno-transform\b/);
    const etag = read.headers.get('etag');

    assert.equal(etag, '"c0ffee"');

    for (const method of ['PATCH', 'DELETE']) {
        assert.equal(
            (await call('/components/comp_01J00000000000000000000001', {}, method)).status,
            428,
        );
        assert.equal(
            (
                await call(
                    '/components/comp_01J00000000000000000000001',
                    { 'if-match': '"old"' },
                    method,
                )
            ).status,
            412,
        );
        const done = await call(
            '/components/comp_01J00000000000000000000001',
            { 'if-match': etag! },
            method,
        );

        assert.equal(done.status, 200);
        assert.equal((await done.json()).withdrawn, method === 'DELETE' ? true : undefined);
        // The validator the next edit sends back.
        assert.equal(done.headers.get('etag'), '"c0ffee01"');
    }
});

test('the public gateway refuses an unverified component create before forwarding', async () => {
    fresh('true');
    const response = await call(
        '/components',
        { 'x-dfo-visitor-token': 'caller supplied' },
        'POST',
    );

    assert.equal(response.status, 401);
    assert.equal((await response.json()).code, 'unauthenticated');
    assert.equal(seen.length, 0);
});

test('v2 relays a visitor token to the API for a verified key and enforces the key policy', async (t) => {
    fresh('true');
    const signingKey = generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey;
    const secret = JSON.stringify({ ...signingKey.export({ format: 'jwk' }), kid: 'website-test' });
    const key = signKey(`dfo_k_${'v'.repeat(32)}`, [SECRET]);
    const env = {
        V2_VISITOR_TOKENS_ENABLED: 'true',
        DFO_TOKEN_SIGNING_KEY: secret,
        DFO_TOKEN_ISSUER: 'website-test',
    };
    const previousEnv = Object.entries(env).map(([name]) => [name, process.env[name]] as const);
    const previous = { ...accessDeps };
    const hits: [string, number][] = [];
    let blocked = false;
    let available = true;

    Object.assign(process.env, env);
    t.after(() => {
        for (const [name, value] of previousEnv) {
            if (value === undefined) delete process.env[name];
            else process.env[name] = value;
        }
        Object.assign(accessDeps, previous);
    });
    accessDeps.verifier = {
        cacheSize: () => 0,
        cachedValid: async () => undefined,
        verify: async () =>
            available
                ? {
                      kind: 'valid',
                      keyId: 'key_1',
                      accountId: 'account_key',
                      rateLimit: 25,
                      accountDailyLimit: 100,
                      dailyLimit: 10,
                      expiresAt: null,
                  }
                : { kind: 'unavailable' },
    };
    accessDeps.hitAccount = async (surface, account, limit) => {
        assert.equal(surface, 'api');
        hits.push([account, limit]);

        return { allowed: true, limit, remaining: limit - 1, reset: 10 };
    };
    accessDeps.hitDaily = async (counter, limit) => {
        hits.push([counter, limit]);

        return { allowed: !blocked, limit, remaining: blocked ? 0 : limit - 1, reset: 3600 };
    };

    const headers = { authorization: `Bearer ${key}`, 'x-dfo-visitor-token': 'caller supplied' };
    const accepted = await call('/components', headers, 'POST');

    assert.equal(accepted.status, 202);
    assert.equal(accepted.headers.get('x-ratelimit-limit'), null);
    assert.equal(seen[0]?.headers['x-api-key'], undefined);
    assert.equal(seen[0]?.headers['x-dfo-visitor-token'], undefined);
    const credential = seen[0]?.headers.authorization?.split(' ')[1];

    assert.ok(credential && credential !== key);
    const claim = credential.split('.')[1];

    assert.ok(claim);
    const jwt = JSON.parse(Buffer.from(claim, 'base64url').toString());

    assert.equal(jwt.sub, 'account_key');
    assert.equal(jwt.tier, 'user');
    assert.equal(jwt.scope, 'builds components');
    assert.deepEqual(
        hits.map(([, limit]) => limit),
        [25, 10, 100],
    );
    blocked = true;
    const limited = await call('/search/resolve', headers);

    assert.equal(limited.status, 429);
    assert.equal(seen.length, 1);
    assert.equal((await limited.json()).code, 'allowance_exhausted');
    available = false;
    const unavailable = await call('/search/resolve', headers);

    assert.equal(unavailable.status, 503);
    assert.equal((await unavailable.json()).code, 'upstream_unavailable');
    assert.equal(seen.length, 1);
});
