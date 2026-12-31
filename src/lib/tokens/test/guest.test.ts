import '../../test/serverModules.ts';

import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';

import { setEnv } from '../../test/siteProof.ts';

process.env.CALLER_HMAC_KEY = 'test-hmac-key';
process.env.TRUSTED_PROXY_HOPS = '0';
process.env.TURNSTILE_SECRET_KEY = 'test-turnstile-secret';

const { guestDeps, registerGuest } = await import('../issue.ts');
const { guestSubject } = await import('../guest.ts');
const { NextRequest } = await import('next/server.js');

// Registration opens where the server can sign tokens. It signs none itself.
const configureTokens = (t: TestContext) =>
    setEnv(t, { DFO_TOKEN_SIGNING_KEY: 'set', DFO_TOKEN_ISSUER: 'https://site.test' });

// A container builds the request URL from its bind address, so the public
// host is in the headers alone.
const request = (token: string, cookie?: string, origin = 'https://site.test') =>
    new NextRequest('https://0.0.0.0:8080/api/guest', {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            host: 'site.test',
            ...(origin && { origin }),
            'x-forwarded-for': '203.0.113.7',
            ...(cookie ? { cookie } : {}),
        },
        body: JSON.stringify({ token }),
    });

test('guest registrations require Turnstile and stop at five per address', async (t) => {
    let count = 0;
    guestDeps.checkTurnstile = async (token) => token === 'valid';
    guestDeps.hitDaily = async (key, limit) => {
        assert.match(key, /^guest-issue:ip:[0-9a-f]{32}$/);
        assert.equal(limit, 5);
        count += 1;

        return {
            allowed: count <= limit,
            limit,
            remaining: Math.max(0, limit - count),
            reset: 100,
        };
    };
    assert.equal((await registerGuest(request('valid'))).status, 404);
    configureTokens(t);

    for (const origin of ['https://other.test', 'https://0.0.0.0:8080', '']) {
        const foreign = await registerGuest(request('valid', undefined, origin));

        assert.equal(foreign.status, 403, origin);
        assert.equal((await foreign.json()).code, 'cross_origin');
        assert.equal(foreign.headers.get('set-cookie'), null);
    }

    const invalid = await registerGuest(request('failed'));

    assert.equal(invalid.status, 400);
    assert.equal(invalid.headers.get('set-cookie'), null);
    assert.equal(count, 0);

    for (let index = 0; index < 5; index++) {
        const issued = await registerGuest(request('valid'));
        const cookie = issued.headers.get('set-cookie') ?? '';

        assert.equal(issued.status, 204);
        assert.match(cookie, /HttpOnly/i);
        assert.match(cookie, /Secure/i);
        assert.match(cookie, /SameSite=lax/i);
        assert.ok(guestSubject(new Headers({ cookie })));

        const existing = await registerGuest(request('unused', cookie));

        assert.equal(existing.status, 204);
        assert.equal(existing.headers.get('set-cookie'), null);
        assert.equal(count, index + 1);
    }

    const refused = await registerGuest(request('valid'));

    assert.equal(refused.status, 429);
    assert.equal(refused.headers.get('set-cookie'), null);
    assert.equal(refused.headers.get('retry-after'), '100');
    assert.equal((await refused.json()).code, 'allowance_exhausted');
});

test('a failed verification logs the operation and the error name alone', async (t) => {
    const logged = t.mock.method(console, 'error', () => {});

    configureTokens(t);
    guestDeps.checkTurnstile = async (token) => {
        throw new TypeError(`no answer for ${token} under test-turnstile-secret`);
    };

    assert.equal((await registerGuest(request('visitor-response'))).status, 503);
    assert.deepEqual(
        logged.mock.calls.map(({ arguments: args }) => args),
        [['operation_failed', { operation: 'guest_registration', error: 'TypeError' }]],
    );
});
