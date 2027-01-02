/**
 * The Studio proxy answers a request whose body fails to read with a problem
 * document, not a bare 500: 400 when the client dropped the connection, a
 * retryable 503 for any other failure. It counts a call per visitor when the
 * call carries a valid visitor token, and per address otherwise.
 */
import '../../test/serverModules.ts';

import assert from 'node:assert/strict';
import test from 'node:test';

import type { NextRequest } from 'next/server';

const { studioProxy } = await import('../studioProxy.ts');
const { accessDeps, STUDIO_API_BASE } = await import('../../proxy/forward.ts');
const { BACKSTOP_LIMITS, COOKIELESS_LIMITS, LIMITS } = await import('../../proxy/rateLimit.ts');
const { mintVisitorToken, visitorKey } = await import('../../proxy/visitor.ts');

const handler = studioProxy({
    getUser: async () => null,
    ownersOf: async () => [],
    claimOwner: async () => [],
});

const readFailure = async (signal: AbortSignal) => {
    const body = new ReadableStream<Uint8Array>({
        pull: () => {
            throw new Error('read failed');
        },
    });
    const req = Object.assign(
        new Request('http://site.test/api/v1/studio/turn', {
            method: 'POST',
            body,
            signal,
            duplex: 'half',
        } as RequestInit),
        { nextUrl: new URL('http://site.test/api/v1/studio/turn') },
    ) as unknown as NextRequest;

    const res = await handler(req, { params: Promise.resolve({ path: ['turn'] }) });

    return { res, document: await res.json() };
};

test('studioProxy: answers a body read after a client abort with a 400 problem document', async (t) => {
    t.mock.method(console, 'error', () => {});
    t.mock.method(console, 'warn', () => {});

    const controller = new AbortController();

    controller.abort();

    const { res, document } = await readFailure(controller.signal);

    assert.equal(res.status, 400);
    assert.equal(res.headers.get('content-type'), 'application/problem+json');
    assert.equal(document.retryable, false);
});

test('studioProxy: answers any other body read failure with a retryable 503', async (t) => {
    t.mock.method(console, 'error', () => {});
    t.mock.method(console, 'warn', () => {});

    const { res, document } = await readFailure(new AbortController().signal);

    assert.equal(res.status, 503);
    assert.equal(res.headers.get('content-type'), 'application/problem+json');
    assert.equal(document.code, 'transient_unavailable');
    assert.equal(document.retryable, true);
});

test('studioProxy: counts per visitor with a valid visitor token, else on the cookieless count', async (t) => {
    const callerKey = process.env.CALLER_HMAC_KEY;
    const original = { ...accessDeps };

    process.env.CALLER_HMAC_KEY = 'studio-test-key';
    t.after(() => {
        Object.assign(accessDeps, original);

        if (callerKey === undefined) {
            delete process.env.CALLER_HMAC_KEY;
        } else {
            process.env.CALLER_HMAC_KEY = callerKey;
        }
    });

    const log: string[] = [];
    let allowed = true;
    const verdict = (limit: number) => ({ allowed, limit, remaining: allowed ? 1 : 0, reset: 30 });

    accessDeps.hitAddress = async (surface, _ip, limit) => {
        log.push(`address:${surface}:${limit}`);

        return verdict(limit);
    };
    // Logs the counts of each plan, the call's own then the address's
    // backstop, and refuses on the call's own count when `allowed` is false.
    accessDeps.admit = async (plan) => {
        const [surface, kind] = plan.minute.key.split(':');

        log.push(
            `${kind === 'visitor' ? 'visitor' : 'cookieless'}:${surface}:${plan.minute.limit}`,
        );

        for (const counter of [plan.backstop, plan.day, plan.ceiling]) {
            if (counter) {
                log.push(
                    counter === plan.backstop
                        ? `backstop:${surface}:${counter.limit}`
                        : `daily:${counter.key}:${counter.limit}`,
                );
            }
        }

        return {
            refusedBy: allowed ? null : 'minute',
            verdicts: { minute: verdict(plan.minute.limit) },
        };
    };
    // Logged so the assertions below show the daily allowance is never spent.
    accessDeps.hitDaily = async (counterKey, limit) => {
        log.push(`daily:${counterKey}:${limit}`);

        return verdict(limit);
    };

    const options = (headers: Record<string, string> = {}) =>
        handler(
            Object.assign(
                new Request('http://site.test/api/v1/studio/turn', { method: 'OPTIONS', headers }),
                { nextUrl: new URL('http://site.test/api/v1/studio/turn') },
            ) as unknown as NextRequest,
            { params: Promise.resolve({ path: ['turn'] }) },
        );
    const cookie = `dfo_v=${mintVisitorToken(visitorKey('studio-test-key'), Date.now())}`;

    const visitor = await options({ cookie });
    const cookieless = await options();

    assert.equal(visitor.status, 204);
    assert.equal(visitor.headers.get('x-dfo-limit-tier'), 'visitor');
    assert.equal(cookieless.status, 204);
    assert.equal(cookieless.headers.get('x-dfo-limit-tier'), 'address');
    assert.deepEqual(log, [
        `visitor:api:${LIMITS.api}`,
        `backstop:api:${BACKSTOP_LIMITS.api}`,
        `cookieless:api:${COOKIELESS_LIMITS.api}`,
        `backstop:api:${BACKSTOP_LIMITS.api}`,
    ]);

    // A refusal is the rate_limited document, with no API key hint: the Studio ignores keys.
    allowed = false;

    const refused = await options();
    const document = await refused.json();

    assert.equal(refused.status, 429);
    assert.equal(document.code, 'rate_limited');
    assert.ok(!document.detail.includes('/docs/build/keys-and-limits'));
});

test('studioProxy: forwards a guest read of a card’s places to the harness with its query', async (t) => {
    const original = { ...accessDeps };

    t.after(() => Object.assign(accessDeps, original));
    accessDeps.admit = async (plan) => ({
        refusedBy: null,
        verdicts: { minute: { allowed: true, limit: plan.minute.limit, remaining: 1, reset: 30 } },
    });

    const answer = { component_id: 'cmp_1', role: 'destination', options: [], truncated: false };
    const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json(answer));
    const query = 'conversation_id=conv-guest&component_id=cmp_1&role=destination';
    const url = `http://site.test/api/v1/studio/places?${query}`;
    const res = await handler(
        Object.assign(new Request(url), { nextUrl: new URL(url) }) as unknown as NextRequest,
        { params: Promise.resolve({ path: ['places'] }) },
    );

    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), answer);
    assert.equal(fetch.mock.callCount(), 1);
    assert.equal(
        String(fetch.mock.calls[0]?.arguments[0]),
        `${STUDIO_API_BASE}/api/studio/places?${query}`,
    );
});

test('studioProxy with native components refuses an unverified guest before forwarding', async (t) => {
    const oldComponents = process.env.V2_COMPONENTS_ENABLED;
    const oldTokens = process.env.V2_VISITOR_TOKENS_ENABLED;
    const original = { ...accessDeps };
    t.after(() => {
        Object.assign(accessDeps, original);
        if (oldComponents === undefined) delete process.env.V2_COMPONENTS_ENABLED;
        else process.env.V2_COMPONENTS_ENABLED = oldComponents;
        if (oldTokens === undefined) delete process.env.V2_VISITOR_TOKENS_ENABLED;
        else process.env.V2_VISITOR_TOKENS_ENABLED = oldTokens;
    });
    process.env.V2_COMPONENTS_ENABLED = 'true';
    process.env.V2_VISITOR_TOKENS_ENABLED = 'true';
    accessDeps.admit = async (plan) => ({
        refusedBy: null,
        verdicts: { minute: { allowed: true, limit: plan.minute.limit, remaining: 1, reset: 30 } },
    });
    const upstream = t.mock.method(globalThis, 'fetch', async () => Response.json({}));
    const url = 'http://site.test/api/v1/studio/turn';
    const response = await handler(
        Object.assign(
            new Request(url, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'x-dfo-visitor-token': 'forged' },
                body: JSON.stringify({
                    kind: 'turn.request',
                    schema_version: 1,
                    conversation_id: 'guest-1',
                    message: 'A question',
                }),
            }),
            { nextUrl: new URL(url) },
        ) as unknown as NextRequest,
        { params: Promise.resolve({ path: ['turn'] }) },
    );

    assert.equal(response.status, 403);
    assert.equal((await response.json()).code, 'guest_verification_required');
    assert.equal(upstream.mock.callCount(), 0);
});

// A turn body holds the seeds of a hand-off. A full spec seed (`handoffSeeds`:
// `{ spec, operations }`) runs to 420 KB, so one is read and forwarded; a body
// past the turn cap is refused with a 413 before it reaches the harness.
test('studioProxy: forwards a turn body holding a full spec seed and refuses one past the cap', async (t) => {
    const { MAX_TURN_BODY_BYTES } = await import('../studioAccess.ts');
    const original = { ...accessDeps };

    t.after(() => Object.assign(accessDeps, original));
    accessDeps.admit = async (plan) => ({
        refusedBy: null,
        verdicts: { minute: { allowed: true, limit: plan.minute.limit, remaining: 1, reset: 30 } },
    });

    // The turn spends one prompt of the guest allowance; the counter admits it.
    const { counterDb } = await import('@/lib/db');

    t.mock.method(counterDb, 'execute', async () => ({
        rows: [{ count: 1, window_start: new Date(), reset: 60 }],
    }));

    const upstream = t.mock.method(globalThis, 'fetch', async () => Response.json({}));
    const turnOf = (bytes: number) => {
        const shell = (definition: string) =>
            JSON.stringify({
                kind: 'turn.request',
                schema_version: 1,
                conversation_id: 'conv-seed',
                message: 'A question',
                seeds: [{ spec: { spec_id: 's1', definition }, operations: [] }],
            });
        const fill = bytes - Buffer.byteLength(shell(''));

        return shell('x'.repeat(fill));
    };
    const post = (body: string) => {
        const url = 'http://site.test/api/v1/studio/turn';

        return handler(
            Object.assign(
                new Request(url, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body,
                }),
                { nextUrl: new URL(url) },
            ) as unknown as NextRequest,
            { params: Promise.resolve({ path: ['turn'] }) },
        );
    };

    const seeded = turnOf(420_000);
    const accepted = await post(seeded);

    assert.equal(accepted.status, 200);
    assert.equal(upstream.mock.callCount(), 1);

    const sent = (upstream.mock.calls[0]?.arguments[1] as RequestInit | undefined)?.body;
    const sentText = typeof sent === 'string' ? sent : new TextDecoder().decode(sent as Uint8Array);

    assert.equal(sentText, seeded);

    const refused = await post(turnOf(MAX_TURN_BODY_BYTES + 1));

    assert.equal(refused.status, 413);
    assert.equal((await refused.json()).code, 'payload_too_large');
    assert.equal(upstream.mock.callCount(), 1);
});
