/**
 * The `/v2/*` gateway (src/app/v2, src/lib/proxy/v2): closed while
 * V2_VERSIONS_ENABLED is off, and while it is on a 1:1 mirror of dfo-apis's
 * `/v2` through forward(), with its key check, its allowance by route group,
 * `Prefer` up, and the API's own `Location` back. Route 4's event stream
 * comes back as each event is sent, and the caller digest folds an IPv6
 * address to its /56.
 */
import '../../test/serverModules.ts';

import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createHmac } from 'node:crypto';
import { createServer, type IncomingHttpHeaders, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import test from 'node:test';

import { signKey } from '../../auth/keyTag.ts';
import { generatedAnswer, sseFrame, answerEvents } from '../../search/v2/test/fixtures/streams.ts';

const SECRET = 'a-key-tag-secret-for-the-tests-0000';

process.env.CALLER_HMAC_KEY = 'test-hmac-key';
process.env.DFO_CALLER_PRINCIPAL = 'test-principal';
process.env.TRUSTED_PROXY_HOPS = '0';
process.env.API_KEY_TAG_SECRETS = SECRET;

const { accessDeps } = await import('../forward.ts');
const { NextRequest } = await import('next/server.js');
const V2 = await import('../../../app/v2/[[...path]]/route.ts');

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

// What the upstream saw of each call: method, path and headers.
const seen: { method: string; url: string; headers: IncomingHttpHeaders }[] = [];
const upstream = createServer((req, res) => {
    seen.push({ method: req.method ?? '', url: req.url ?? '', headers: req.headers });

    if (req.url === '/v2/search/resolve' && req.headers.accept === 'text/event-stream') {
        streamAnswer(res);
        return;
    }

    res.writeHead(202, {
        'content-type': 'application/json',
        location: '/v2/jobs/job_01J0000000000000000000000A',
        'retry-after': '3',
        'preference-applied': 'wait=25',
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
        assert.deepEqual(counted, ['api']);
    },
);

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
