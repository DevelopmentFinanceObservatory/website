/**
 * The identity headers `forward()` sends per upstream kind: dfo-apis gets the
 * principal, the caller and the surface, and the client's X-DFO-Client; any
 * other upstream gets the caller and account the route names, and neither
 * the principal nor the surface. A client-sent identity header never survives.
 */
import '../../test/serverModules.ts';

import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import test from 'node:test';

import type { NextRequest } from 'next/server';

import type { ForwardOptions } from '../forward.ts';
import { contractExempt } from '../../test/contractReplies.ts';

// Echoes the request headers it received as JSON.
const upstream = createServer((req, res) => {
    contractExempt(
        res,
        'an echo of the request headers answers every path the identity tests send',
    );
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(req.headers));
});

upstream.listen(0, '127.0.0.1');
await once(upstream, 'listening');
test.after(() => {
    upstream.closeAllConnections();
    upstream.close();
});

const apisBase = `http://127.0.0.1:${(upstream.address() as AddressInfo).port}`;
// The same server under another origin, so it is not dfo-apis.
const otherBase = `http://localhost:${(upstream.address() as AddressInfo).port}`;

// caller.ts reads its settings at import, so set them before loading it.
process.env.SEARCH_API_BASE = apisBase;
process.env.STUDIO_API_BASE = otherBase;
process.env.DFO_CALLER_PRINCIPAL = 'secret';
process.env.CALLER_HMAC_KEY = 'test-key';
process.env.TRUSTED_PROXY_HOPS = '0';
process.env.EXPORT_ID_HMAC_KEY = 'export-key';

const { forward } = await import('../forward.ts');
const { studioIdentity } = await import('../studioIdentity.ts');
const { exportDigest } = await import('../account.ts');
const { accountCaller, countedBucket, countedCaller } = await import('../caller.ts');

const IDENTITY = [
    'x-dfo-caller',
    'x-dfo-caller-principal',
    'x-dfo-surface',
    'x-dfo-account',
    'x-dfo-studio-address',
];

// A client that tries to name itself.
const FORGED = {
    'x-forwarded-for': '203.0.113.7',
    'x-dfo-caller': 'ip:forged',
    'x-dfo-caller-principal': 'forged',
    'x-dfo-surface': 'studio',
    'x-dfo-account': 'forged',
    'x-dfo-studio-address': `ip:${'f'.repeat(32)}`,
};

const received = async (
    target: string,
    headers: Record<string, string>,
    route: Pick<ForwardOptions, 'caller' | 'account' | 'studioAddress' | 'studioVisitorToken'> = {},
): Promise<Record<string, string>> => {
    const res = await forward(
        new Request('http://site.test/api/v1/datasets', { headers }) as NextRequest,
        { target, unreachable: 'unreachable', ...route },
    );
    const echoed = (await res.json()) as Record<string, string>;

    return Object.fromEntries(
        Object.entries(echoed).filter(
            ([name]) => IDENTITY.includes(name) || name === 'x-dfo-client',
        ),
    );
};

test('forward: dfo-apis gets the surface website for a same-origin fetch', async () => {
    const sent = await received(`${apisBase}/api/datasets`, {
        ...FORGED,
        'sec-fetch-site': 'same-origin',
    });

    assert.equal(sent['x-dfo-caller-principal'], 'secret');
    assert.match(sent['x-dfo-caller'] ?? '', /^ip:[0-9a-f]{32}$/);
    assert.equal(sent['x-dfo-surface'], 'website');
    assert.equal('x-dfo-account' in sent, false);
});

test('forward: dfo-apis gets the surface api and the X-DFO-Client of an SDK call', async () => {
    const sent = await received(`${apisBase}/api/datasets`, {
        ...FORGED,
        'x-dfo-client': 'dfo-python/0.4.1 (CPython 3.12)',
    });

    assert.equal(sent['x-dfo-surface'], 'api');
    assert.equal(sent['x-dfo-client'], 'dfo-python/0.4.1 (CPython 3.12)');
    assert.equal(sent['x-dfo-caller-principal'], 'secret');
});

test('forward: another upstream gets the route’s caller and account only', async () => {
    const sent = await received(
        `${otherBase}/api/studio/turn`,
        { ...FORGED, 'sec-fetch-site': 'same-origin' },
        { caller: async () => 'ip:visitor', account: async () => 'digest' },
    );

    assert.deepEqual(sent, { 'x-dfo-caller': 'ip:visitor', 'x-dfo-account': 'digest' });
});

test('forward: a guest’s call to another upstream carries no account', async () => {
    const sent = await received(`${otherBase}/api/studio/turn`, FORGED, {
        caller: async () => 'ip:visitor',
    });

    assert.deepEqual(sent, { 'x-dfo-caller': 'ip:visitor' });
});

// The Studio route's identity options sent through the real forward().
const studioSent = (route: string, readUserId: () => Promise<string | null>) =>
    received(
        `${otherBase}/api/studio/${route}`,
        { ...FORGED, 'sec-fetch-site': 'same-origin' },
        studioIdentity(route, new Headers(FORGED), readUserId),
    );

test('studioIdentity: a signed-in turn, interrupt or resume names the account', async () => {
    for (const route of ['turn', 'interrupt', 'resume']) {
        let reads = 0;
        const sent = await studioSent(route, async () => {
            reads += 1;

            return 'user_1';
        });

        assert.match(sent['x-dfo-caller'] ?? '', /^user:[0-9a-f]{32}$/, route);
        assert.equal(sent['x-dfo-caller'], accountCaller('user_1'), route);
        assert.equal(sent['x-dfo-account'], exportDigest('user_1', 'export-key'), route);
        assert.equal('x-dfo-caller-principal' in sent, false, route);
        assert.equal(reads, 1, route);
    }
});

test('forward: a credential that cannot be made answers 503 and logs no message', async (t) => {
    const logged = t.mock.method(console, 'error', () => {});
    const res = await forward(
        new Request('http://site.test/v2/components', { method: 'POST' }) as NextRequest,
        {
            target: `${apisBase}/v2/components`,
            unreachable: 'unreachable',
            visitorToken: () => {
                throw new SyntaxError('Unexpected token in {"d":"private-part"}');
            },
        },
    );

    assert.equal(res.status, 503);
    assert.deepEqual(
        logged.mock.calls.map(({ arguments: args }) => args),
        [['operation_failed', { operation: 'visitor_credential', error: 'SyntaxError' }]],
    );
});

test('studioIdentity: a guest’s turn names the visitor and no account', async () => {
    const sent = await studioSent('turn', async () => null);

    assert.match(sent['x-dfo-caller'] ?? '', /^ip:[0-9a-f]{32}$/);
    assert.equal('x-dfo-account' in sent, false);
});

test('studioIdentity: cancel and composition send neither header', async () => {
    for (const route of ['cancel', 'composition']) {
        const sent = await studioSent(route, async () => assert.fail('session read'));

        assert.deepEqual(sent, {}, route);
    }
});

test('studioIdentity: a session read that rejects forwards the call without an account', async () => {
    const sent = await studioSent('turn', () => Promise.reject(new Error('session store down')));

    assert.match(sent['x-dfo-caller'] ?? '', /^ip:/);
    assert.equal('x-dfo-account' in sent, false);
});

test(
    'studioIdentity: a session read that never answers forwards the interrupt without an account',
    { timeout: 5_000 },
    async (t) => {
        t.mock.method(console, 'error', () => {});
        t.mock.timers.enable({ apis: ['setTimeout'] });

        const pending = studioSent('interrupt', () => new Promise<never>(() => {}));

        await new Promise((resolve) => setImmediate(resolve));
        t.mock.timers.tick(1_000);
        t.mock.timers.reset();

        const sent = await pending;

        assert.match(sent['x-dfo-caller'] ?? '', /^ip:/);
        assert.equal('x-dfo-account' in sent, false);
    },
);

test('studioIdentity: a call the admit check refuses reads no session', async () => {
    let reads = 0;
    const res = await forward(
        new Request('http://site.test/api/v1/studio/turn', { headers: FORGED }) as NextRequest,
        {
            target: `${otherBase}/api/studio/turn`,
            unreachable: 'unreachable',
            admit: async () => new Response(null, { status: 429 }),
            ...studioIdentity('turn', new Headers(FORGED), async () => {
                reads += 1;

                return 'user_1';
            }),
        },
    );

    assert.equal(res.status, 429);
    assert.equal(reads, 0);
});

test('studioIdentity: a visitor is named by the key the /v2 gateway counts it by, one /56', async () => {
    // Two addresses of one /56, in different /64s.
    const visitor = { ...FORGED, 'x-forwarded-for': '2001:db8:1:2ff::1' };
    const sibling = { ...FORGED, 'x-forwarded-for': '2001:db8:1:201::9' };
    const viaStudio = await received(
        `${otherBase}/api/studio/turn`,
        visitor,
        studioIdentity('turn', new Headers(visitor), async () => null),
    );
    const viaV2 = async (headers: Record<string, string>) =>
        (
            (await (
                await forward(
                    new Request('http://site.test/v2/search/resolve', { headers }) as NextRequest,
                    {
                        target: `${apisBase}/v2/search/resolve`,
                        unreachable: 'unreachable',
                        callerBucket: countedBucket,
                    },
                )
            ).json()) as Record<string, string>
        )['x-dfo-caller'];

    assert.match(viaStudio['x-dfo-caller'] ?? '', /^ip:[0-9a-f]{32}$/);
    assert.equal(viaStudio['x-dfo-caller'], await viaV2(visitor));
    assert.equal(viaStudio['x-dfo-caller'], await viaV2(sibling));
    // An /api/v1 call keeps the /64, so the two addresses stay apart there.
    assert.notEqual(
        (await received(`${apisBase}/api/datasets`, visitor))['x-dfo-caller'],
        (await received(`${apisBase}/api/datasets`, sibling))['x-dfo-caller'],
    );
});

// An upstream that sends no headers (`/silent`), or its headers and one
// chunk of a JSON body and then nothing (`/stalled`).
const quiet = createServer((req, res) => {
    if (req.url === '/stalled') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.write('{"items":');
    }
});

quiet.listen(0, '127.0.0.1');
await once(quiet, 'listening');
test.after(() => {
    quiet.closeAllConnections();
    quiet.close();
});

const quietBase = `http://127.0.0.1:${(quiet.address() as AddressInfo).port}`;
const TIMEOUTS = { headersMs: 100, bodyIdleMs: 100 };

test('forward: an upstream past its headers timeout answers the unreachable problem', async () => {
    const started = Date.now();
    const res = await forward(new Request('http://site.test/v2/x') as NextRequest, {
        target: `${quietBase}/silent`,
        unreachable: 'unreachable',
        timeouts: TIMEOUTS,
    });

    assert.equal(res.status, 502);
    assert.ok(Date.now() - started < 2_000);
});

test('forward: a buffered body that goes quiet past its idle timeout errors', async () => {
    const res = await forward(new Request('http://site.test/v2/x') as NextRequest, {
        target: `${quietBase}/stalled`,
        unreachable: 'unreachable',
        timeouts: TIMEOUTS,
    });

    assert.equal(res.status, 200);
    await assert.rejects(res.text(), /sent nothing for 100 ms/);
});

test('the /v2 gateway waits on headers past the longest Prefer wait the contract takes', async () => {
    const { V2_TIMEOUTS } = await import('../v2.ts');

    assert.ok(V2_TIMEOUTS.headersMs > 60_000);
});

test('Studio carries the account and a separate proxy-derived address', async (t) => {
    const enabled = process.env.V2_VISITOR_TOKENS_ENABLED;
    t.after(() => {
        if (enabled === undefined) delete process.env.V2_VISITOR_TOKENS_ENABLED;
        else process.env.V2_VISITOR_TOKENS_ENABLED = enabled;
    });
    process.env.V2_VISITOR_TOKENS_ENABLED = 'true';

    const options = studioIdentity('turn', new Headers(FORGED), async () => 'user_1');
    const sent = await received(`${otherBase}/api/studio/turn`, FORGED, {
        ...options,
        studioVisitorToken: async () => undefined,
    });

    assert.equal(sent['x-dfo-caller'], accountCaller('user_1'));
    assert.equal(sent['x-dfo-studio-address'], countedCaller(new Headers(FORGED)));
    assert.notEqual(sent['x-dfo-studio-address'], FORGED['x-dfo-studio-address']);
    const apis = await received(`${apisBase}/api/datasets`, FORGED, options);
    assert.equal(apis['x-dfo-studio-address'], undefined);
});

test('/mcp names an address by the block dfo-apis counts it by', async () => {
    const { NextRequest } = await import('next/server.js');
    const { POST } = await import('../../../app/mcp/[[...path]]/route.ts');
    const callerOf = async (address: string) => {
        const headers = { ...FORGED, 'x-forwarded-for': address };
        const res = await POST(
            new NextRequest('http://site.test/mcp', { method: 'POST', headers, body: '{}' }),
            { params: Promise.resolve({}) },
        );

        return ((await res.json()) as Record<string, string>)['x-dfo-caller'];
    };

    const caller = await callerOf('2001:db8:1:201::1');
    assert.match(caller ?? '', /^ip:[0-9a-f]{32}$/);
    assert.equal(await callerOf('2001:db8:1:2ff::1'), caller);
    assert.notEqual(await callerOf('2001:db8:1:301::1'), caller);
});
