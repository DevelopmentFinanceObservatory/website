/**
 * `forward()` relays an upstream body as fetch decoded it. Next drops a route
 * handler's Content-Encoding, so a body the proxy encoded itself would reach
 * the client as unlabelled bytes. A body that fails before its first byte is
 * answered with a 502, and one that fails later reaches the client streamed.
 */
import '../../test/serverModules.ts';

import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import test from 'node:test';
import { gzipSync } from 'node:zlib';

import type { NextRequest } from 'next/server';

const { accessDeps, forward } = await import('../forward.ts');
const { NextRequest: NextRequestClass } = await import('next/server.js');
const { CONDITIONAL_CORS_HEADERS, PUBLIC_GRAPH_PATHS } = await import('../headers.ts');

// Over 1 KiB of JSON, so an encoder that skips small bodies would still act on it.
const JSON_BODY = Buffer.from(
    JSON.stringify({ rows: Array.from({ length: 200 }, (_, id) => ({ id, name: `row-${id}` })) }),
);

// The upstream responses held open, by path, for a test to finish.
const held = new Map<string, ServerResponse>();
// The status of each first-party path whose refusal sends half a body and stalls.
const STALLED_STATUS = {
    '/internal/forbidden-stalls': 403,
    '/internal/timeout-stalls': 408,
    '/internal/precondition-stalls': 412,
} as const;
// The request headers the upstream last received, by path.
const received = new Map<string, Record<string, string | string[] | undefined>>();
// The body bytes the Graph variables route last received, as text.
let receivedBody = '';

// The upstream, one behaviour per path. /gzip gzips its body and labels it,
// as dfo-apis may. /reset sends headers and closes before any body byte.
// /fails-later and /stalls send one chunk and are held. /empty sends no body.
// /events sends event-stream headers and is held. /echo answers with the
// request body it received. /api/graph/variables answers as a dfo-apis Graph
// read: a 304 to the If-None-Match that names its ETag, a CORS preflight to
// an OPTIONS that carries an Origin, and the headers of the last call it
// received in `received`. /api/graph/gzip gzips its body under a strong ETag.
// /api/graph/variables/table fails as /reset does.
const upstream = createServer((req, res) => {
    if (req.url === '/api/graph/variables') {
        received.set(req.url, { ...req.headers });

        const tagged = { etag: '"g1"', vary: 'Origin', 'cache-control': 'public, max-age=60' };

        if (req.method === 'OPTIONS') {
            receivedBody = '';
            req.on('data', (chunk: Buffer) => (receivedBody += chunk.toString()));
            req.on('end', () =>
                res
                    .writeHead(req.headers.origin ? 200 : 400, {
                        'access-control-allow-origin': '*',
                        'access-control-allow-methods': 'GET',
                        'access-control-allow-headers': 'If-None-Match',
                        'access-control-allow-credentials': 'true',
                        'access-control-max-age': '600',
                        vary: 'Origin',
                    })
                    .end(),
            );
        } else if (req.headers['if-none-match'] === '"g1"') {
            res.writeHead(304, tagged).end();
        } else {
            res.writeHead(200, {
                ...tagged,
                'content-type': 'application/json',
                'access-control-allow-origin': '*',
                'access-control-allow-credentials': 'true',
                'access-control-expose-headers': 'ETag',
            }).end(JSON_BODY);
        }

        return;
    }

    switch (req.url) {
        case '/api/graph/gzip': {
            const encoded = gzipSync(JSON_BODY);

            res.writeHead(200, {
                'content-type': 'application/json',
                'content-encoding': 'gzip',
                etag: '"g1"',
            });
            res.end(encoded);
            break;
        }
        case '/echo':
            res.writeHead(200, { 'content-type': 'application/json' });
            req.pipe(res);
            break;
        case '/gzip': {
            const encoded = gzipSync(JSON_BODY);

            res.writeHead(200, {
                'content-type': 'application/json',
                'content-encoding': 'gzip',
                'content-length': encoded.byteLength,
            });
            res.end(encoded);
            break;
        }
        case '/reset':
        case '/api/graph/variables/table':
            res.writeHead(200, { 'content-type': 'application/json' });
            res.flushHeaders();
            // The chunked body never ends, so fetch fails the body.
            res.socket?.end();
            break;
        case '/fails-later':
        case '/stalls':
            res.writeHead(200, { 'content-type': 'application/json' });
            res.write('{"rows": [');
            held.set(req.url, res);
            break;
        case '/empty':
            res.writeHead(200, { 'content-type': 'application/json' });
            res.end();
            break;
        case '/events':
            res.writeHead(200, { 'content-type': 'text/event-stream' });
            res.flushHeaders();
            held.set(req.url, res);
            break;
        case '/internal/x?revision=1':
            res.writeHead(401, { 'content-type': 'application/problem+json' });
            res.end('{"code":"unauthenticated"}');
            break;
        case '/internal/missing':
            res.writeHead(404, { 'content-type': 'application/problem+json' });
            res.end('{"code":"not_found"}');
            break;
        case '/internal/no-route':
            res.writeHead(404, { 'content-type': 'text/plain' }).end('no route');
            break;
        case '/internal/unchanged':
            res.writeHead(304).end();
            break;
        case '/internal/long':
            res.writeHead(503, { 'content-type': 'application/problem+json' });
            res.end(JSON.stringify({ code: 'x', detail: 'y'.repeat(65_536) }));
            break;
        case '/internal/stalls':
            res.writeHead(503, {
                'content-type': 'application/problem+json',
                'retry-after': '7',
            });
            res.write('{"code":');
            break;
        case '/internal/forbidden-stalls':
        case '/internal/timeout-stalls':
        case '/internal/precondition-stalls':
            res.writeHead(STALLED_STATUS[req.url], {
                'content-type': 'application/problem+json',
            });
            res.write('{"code":');
            break;
        default:
            res.writeHead(404).end();
    }
});

upstream.listen(0, '127.0.0.1');
await once(upstream, 'listening');
test.after(() => {
    upstream.closeAllConnections();
    upstream.close();
});

const base = `http://127.0.0.1:${(upstream.address() as AddressInfo).port}`;

const call = (path: string, headers: Record<string, string> = {}): Promise<Response> =>
    forward(new Request(`http://site.test/api/v1${path}`, { headers }) as NextRequest, {
        target: `${base}${path}`,
        unreachable: 'The API is unreachable.',
    });

test('forward: sends the body option in place of a client body already read', async () => {
    const req = new Request('http://site.test/api/v1/echo', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{"conversation_id":"conv-a","conversation_id":"conv-b"}',
    });

    await req.text();

    const res = await forward(req as NextRequest, {
        target: `${base}/echo`,
        unreachable: 'The API is unreachable.',
        body: '{"conversation_id":"conv-b"}',
    });

    assert.equal(res.status, 200);
    assert.equal(await res.text(), '{"conversation_id":"conv-b"}');
});

test('forward: takes the decision on a call already counted and counts nothing more', async () => {
    const verdict = { allowed: true, limit: 120, remaining: 119, reset: 30 };
    const res = await forward(new Request('http://site.test/api/v1/echo') as NextRequest, {
        surface: 'api',
        counted: { identity: { kind: 'anonymous' }, verdict, tier: 'visitor' },
        target: `${base}/empty`,
        unreachable: 'The API is unreachable.',
    });

    assert.equal(res.status, 200);
    assert.equal(res.headers.get('x-ratelimit-remaining'), '119');
    assert.equal(res.headers.get('x-dfo-limit-tier'), 'visitor');

    const refusal = new Response(null, { status: 429 });
    const refused = await forward(new Request('http://site.test/api/v1/echo') as NextRequest, {
        surface: 'api',
        counted: { identity: { kind: 'anonymous' }, verdict, refusal },
        target: `${base}/empty`,
        unreachable: 'The API is unreachable.',
    });

    assert.equal(refused, refusal);

    // An admit refusal, such as the Studio's prompt allowance, comes after
    // the count, so it carries the tier and none of the rate headers.
    const admitted = await forward(new Request('http://site.test/api/v1/echo') as NextRequest, {
        surface: 'api',
        counted: { identity: { kind: 'anonymous' }, verdict, tier: 'visitor' },
        target: `${base}/empty`,
        unreachable: 'The API is unreachable.',
        admit: async () => new Response('{}', { status: 429, headers: { 'Retry-After': '60' } }),
    });

    assert.equal(admitted.status, 429);
    assert.equal(admitted.headers.get('x-dfo-limit-tier'), 'visitor');
    assert.equal(admitted.headers.get('retry-after'), '60');
    assert.equal(admitted.headers.get('x-ratelimit-remaining'), null);
});

for (const acceptEncoding of ['gzip, deflate, br', null]) {
    test(`forward: relays a JSON body unencoded, Accept-Encoding ${acceptEncoding}`, async () => {
        const res = await call(
            '/gzip',
            acceptEncoding ? { 'accept-encoding': acceptEncoding } : {},
        );

        assert.equal(res.status, 200);
        assert.equal(res.headers.get('content-encoding'), null);
        assert.deepEqual(Buffer.from(await res.arrayBuffer()), JSON_BODY);
    });
}

test('forward: answers a body that fails before its first byte with a logged 502', async (t) => {
    const logged = t.mock.method(console, 'error', () => {});
    const res = await call('/reset');

    assert.equal(res.status, 502);
    assert.equal(res.headers.get('content-type'), 'application/problem+json');

    const doc = await res.json();

    assert.equal(doc.code, 'transient_unavailable');
    assert.equal(doc.upstream_status, 200);
    assert.equal(logged.mock.callCount(), 1);
});

test('forward: streams a body that fails after its first chunk, ending it in an error', async () => {
    const res = await call('/fails-later');

    assert.equal(res.status, 200);

    const reader = res.body!.getReader();
    const first = await reader.read();

    assert.equal(Buffer.from(first.value!).toString(), '{"rows": [');
    held.get('/fails-later')!.socket?.end();
    await assert.rejects(reader.read());
});

test(
    'forward: cancels the upstream body when the client leaves mid-body',
    { timeout: 2000 },
    async () => {
        const res = await call('/stalls');
        const reader = res.body!.getReader();

        await reader.read();

        const closed = once(held.get('/stalls')!, 'close');

        await reader.cancel();
        await closed;
    },
);

test('forward: relays an empty body as a 200 with no bytes', async () => {
    const res = await call('/empty');

    assert.equal(res.status, 200);
    assert.equal((await res.arrayBuffer()).byteLength, 0);
});

// A peek would wait for the first event, which is only sent once forward()
// resolves, so the timeout turns that deadlock into a failure.
test(
    'forward: relays an event stream unread, answering before its first event',
    {
        timeout: 2000,
    },
    async () => {
        const res = await call('/events');
        const events = held.get('/events')!;
        const reader = res.body!.getReader();

        events.write('data: first\n\n');
        assert.equal(Buffer.from((await reader.read()).value!).toString(), 'data: first\n\n');

        events.end();
        assert.equal((await reader.read()).done, true);
    },
);

// The Graph route itself, on the 'api' allowance. The counts are fakes:
// `apiRefused` makes every 'api' count refuse the call, and `counted` names
// the surface of each count taken.
process.env.SEARCH_API_BASE = base;
accessDeps.visitorLimits = () => false;

let apiRefused = false;
const counted: string[] = [];

accessDeps.admit = async ({ minute }) => {
    counted.push(minute.key.split(':')[0]!);

    const verdict = {
        allowed: !apiRefused,
        limit: 120,
        remaining: apiRefused ? 0 : 119,
        reset: 30,
    };

    return { refusedBy: apiRefused ? 'minute' : null, verdicts: { minute: verdict } };
};
accessDeps.hitAddress = async (surface) => {
    counted.push(surface);

    return { allowed: true, limit: 600, remaining: 599, reset: 30 };
};

const relayGraph = (request: NextRequest, path: string): Promise<Response> =>
    forward(request, {
        surface: 'api',
        target: `${base}/api/graph${path}`,
        pass: CONDITIONAL_CORS_HEADERS,
        publicRead:
            (request.method === 'GET' || request.method === 'HEAD') && PUBLIC_GRAPH_PATHS.has(path),
        unreachable: 'The Graph API is unreachable.',
    });

const graphCall = (
    path: string,
    { method = 'GET', headers = {} }: { method?: string; headers?: Record<string, string> } = {},
): Promise<Response> =>
    relayGraph(
        new NextRequestClass(`http://site.test/api/v1/graph${path}`, { method, headers }),
        path,
    );

const graphRefused = async (path: string, method = 'GET'): Promise<Response> => {
    apiRefused = true;

    try {
        return await graphCall(path, { method });
    } finally {
        apiRefused = false;
    }
};

test('forward: a Graph read sends If-None-Match and Origin and gets its ETag, Vary and CORS back', async () => {
    const res = await graphCall('/variables', {
        headers: { 'if-none-match': '"old"', origin: 'https://example.org' },
    });

    assert.equal(received.get('/api/graph/variables')!['if-none-match'], '"old"');
    assert.equal(received.get('/api/graph/variables')!.origin, 'https://example.org');
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('etag'), '"g1"');
    // A shared cache may keep the answer, so the credential headers join its Vary.
    assert.equal(res.headers.get('vary'), 'Origin, Authorization, X-API-Key');
    assert.equal(res.headers.get('cache-control'), 'public, max-age=60');
    assert.equal(res.headers.get('access-control-allow-origin'), '*');
    assert.equal(res.headers.get('access-control-expose-headers'), 'ETag');
    assert.equal(res.headers.get('access-control-allow-credentials'), null);
    assert.deepEqual(Buffer.from(await res.arrayBuffer()), JSON_BODY);
});

test('forward: a Graph 304 reaches the client as a 304 with its ETag and no body', async () => {
    const res = await graphCall('/variables', { headers: { 'if-none-match': '"g1"' } });

    assert.equal(res.status, 304);
    assert.equal(res.headers.get('etag'), '"g1"');
    assert.equal(res.headers.get('cache-control'), 'public, max-age=60');
    assert.equal(res.body, null);
});

test('forward: a Graph CORS preflight goes upstream and comes back as dfo-apis answers it', async () => {
    const res = await graphCall('/variables', {
        method: 'OPTIONS',
        headers: {
            origin: 'https://example.org',
            'access-control-request-method': 'GET',
            'access-control-request-headers': 'if-none-match',
        },
    });

    assert.equal(received.get('/api/graph/variables')!['access-control-request-method'], 'GET');
    assert.equal(
        received.get('/api/graph/variables')!['access-control-request-headers'],
        'if-none-match',
    );
    assert.equal(res.status, 200);
    assert.deepEqual(
        Object.fromEntries([...res.headers].filter(([name]) => name.startsWith('access-control-'))),
        {
            'access-control-allow-headers': 'If-None-Match',
            'access-control-allow-methods': 'GET',
            'access-control-allow-origin': '*',
            'access-control-max-age': '600',
        },
    );
});

test('forward: a strong ETag on a Graph body fetch decoded goes back weak', async () => {
    const res = await graphCall('/gzip');

    assert.equal(res.headers.get('etag'), 'W/"g1"');
    assert.deepEqual(Buffer.from(await res.arrayBuffer()), JSON_BODY);
});

test('forward: a Graph CORS preflight spends the preflight allowance, apart from the read', async () => {
    counted.length = 0;
    apiRefused = true;

    try {
        const res = await graphCall('/variables', {
            method: 'OPTIONS',
            headers: { origin: 'https://example.org', 'access-control-request-method': 'GET' },
        });

        assert.equal(res.status, 200);
        assert.deepEqual(counted, ['preflight']);
    } finally {
        apiRefused = false;
    }
});

const NOT_PREFLIGHTS = [
    ['Access-Control-Request-Method', { origin: 'https://example.org' }],
    ['Origin', { 'access-control-request-method': 'GET' }],
] as const;

for (const [missing, headers] of NOT_PREFLIGHTS) {
    test(`forward: an OPTIONS without ${missing} counts on its surface`, async () => {
        counted.length = 0;

        const res = await graphCall('/variables', { method: 'OPTIONS', headers });

        assert.equal(res.status, missing === 'Origin' ? 400 : 200);
        assert.deepEqual(counted, ['api']);
    });
}

test('forward: a Graph CORS preflight sent with a body reaches upstream with no body', async () => {
    const req = new NextRequestClass('http://site.test/api/v1/graph/variables', {
        method: 'OPTIONS',
        headers: {
            origin: 'https://example.org',
            'access-control-request-method': 'GET',
        },
        body: 'smuggled',
    });

    const res = await relayGraph(req, '/variables');

    assert.equal(res.status, 200);
    assert.equal(receivedBody, '');
});

test("forward: the proxy's own 429 and 502 to a public Graph read carry CORS", async (t) => {
    t.mock.method(console, 'error', () => {});

    const refused = await graphRefused('/variables');
    const failed = await graphCall('/variables/table');

    for (const [res, status] of [
        [refused, 429],
        [failed, 502],
    ] as const) {
        assert.equal(res.status, status);
        assert.equal(res.headers.get('access-control-allow-origin'), '*');
        assert.equal(
            res.headers.get('access-control-expose-headers'),
            'Retry-After, X-DFO-Trace-Id',
        );
        assert.equal((await res.json()).trace_id, res.headers.get('x-dfo-trace-id'));
    }

    assert.equal(refused.headers.get('retry-after'), '30');

    // A path dfo-apis keeps private, or a write, gets no CORS from the proxy.
    for (const res of [await graphRefused('/gzip'), await graphRefused('/variables', 'POST')]) {
        assert.equal(res.status, 429);
        assert.equal(res.headers.get('access-control-allow-origin'), null);
    }
});

test('forward: a first-party read that fails logs its status and code, and an unset proof is a 502', async (t) => {
    const logged = t.mock.method(console, 'error', () => {});
    const { LIVE_REFRESH_PRINCIPAL } = process.env;

    t.after(() => {
        if (LIVE_REFRESH_PRINCIPAL === undefined) delete process.env.LIVE_REFRESH_PRINCIPAL;
        else process.env.LIVE_REFRESH_PRINCIPAL = LIVE_REFRESH_PRINCIPAL;
    });

    for (const [principal, status, line] of [
        [undefined, 502, { status: undefined, code: 'proof_unset' }],
        ['wrong', 401, { status: 401, code: 'unauthenticated' }],
    ] as const) {
        if (principal) process.env.LIVE_REFRESH_PRINCIPAL = principal;
        else delete process.env.LIVE_REFRESH_PRINCIPAL;

        const res = await forward(new Request('http://site.test/api/v1/x') as NextRequest, {
            target: `${base}/internal/x?revision=1`,
            unreachable: 'The component drawing is unreachable.',
            firstParty: true,
        });

        assert.equal(res.status, status);
        await res.body?.cancel();
        assert.deepEqual(
            logged.mock.calls.map((entry) => entry.arguments[1]),
            [{ path: '/internal/x', ...line }],
        );
        logged.mock.resetCalls();
    }
});

const firstParty = async (path: string): Promise<Response> =>
    forward(new Request('http://site.test/api/v1/x') as NextRequest, {
        target: `${base}${path}`,
        unreachable: 'The component drawing is unreachable.',
        firstParty: true,
    });

test('forward: a first-party 304 or not_found is relayed unlogged, and a 404 of no route is logged', async (t) => {
    const logged = t.mock.method(console, 'error', () => {});
    const { LIVE_REFRESH_PRINCIPAL } = process.env;

    process.env.LIVE_REFRESH_PRINCIPAL = 'proof';
    t.after(() => {
        if (LIVE_REFRESH_PRINCIPAL === undefined) delete process.env.LIVE_REFRESH_PRINCIPAL;
        else process.env.LIVE_REFRESH_PRINCIPAL = LIVE_REFRESH_PRINCIPAL;
    });

    for (const [path, status, body, logs] of [
        ['/internal/unchanged', 304, '', 0],
        ['/internal/missing', 404, '{"code":"not_found"}', 0],
        ['/internal/no-route', 404, 'no route', 1],
    ] as const) {
        const res = await firstParty(path);

        assert.equal(res.status, status);
        assert.equal(await res.text(), body);
        assert.equal(logged.mock.callCount(), logs, path);
    }
});

test(
    'forward: a first-party refusal that stalls or runs long keeps its status with a problem of the proxy’s own',
    { timeout: 10_000 },
    async (t) => {
        const logged = t.mock.method(console, 'error', () => {});
        const { LIVE_REFRESH_PRINCIPAL } = process.env;
        const { setTimeout: wait } = globalThis;

        // A hundredth of each wait of the proxy's. Node's HTTP client passes its timers an argument,
        // and they keep their time.
        t.mock.method(globalThis, 'setTimeout', ((run: () => void, ms = 0, ...args: []) =>
            wait(run, args.length ? ms : ms / 100, ...args)) as typeof setTimeout);
        process.env.LIVE_REFRESH_PRINCIPAL = 'proof';
        t.after(() => {
            if (LIVE_REFRESH_PRINCIPAL === undefined) delete process.env.LIVE_REFRESH_PRINCIPAL;
            else process.env.LIVE_REFRESH_PRINCIPAL = LIVE_REFRESH_PRINCIPAL;
        });

        // Only a refusal worth another try says so, with the wait the upstream names.
        for (const [path, refused, retry, wait] of [
            ['/internal/long', 503, true, null],
            ['/internal/stalls', 503, true, '7'],
            ['/internal/forbidden-stalls', 403, false, null],
            ['/internal/timeout-stalls', 408, true, null],
            // A 4xx the proxy has no title of its own for.
            ['/internal/precondition-stalls', 412, false, null],
        ] as const) {
            const res = await firstParty(path);
            const { status, title, code, upstream_status, retryable } = await res.json();

            assert.equal(res.status, refused);
            assert.equal(res.headers.get('retry-after'), wait);
            assert.ok(title);
            assert.deepEqual(
                [status, code, upstream_status, retryable],
                [refused, 'transient_unavailable', refused, retry],
            );
            assert.deepEqual(
                logged.mock.calls.map((entry) => entry.arguments[1]),
                [{ path, status: refused, code: 'body_unread' }],
            );
            logged.mock.resetCalls();
        }
    },
);
