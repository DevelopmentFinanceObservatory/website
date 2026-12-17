import '../../test/serverModules.ts';

import assert from 'node:assert/strict';
import test from 'node:test';

process.env.CALLER_HMAC_KEY = 'test-hmac-key';
process.env.TRUSTED_PROXY_HOPS = '0';
process.env.TURNSTILE_SECRET_KEY = 'test-turnstile-secret';

const { guestDeps, registerGuest } = await import('../issue.ts');
const { guestSubject } = await import('../guest.ts');
const { NextRequest } = await import('next/server.js');

const request = (token: string, cookie?: string) =>
    new NextRequest('https://site.test/api/guest', {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            origin: 'https://site.test',
            'x-forwarded-for': '203.0.113.7',
            ...(cookie ? { cookie } : {}),
        },
        body: JSON.stringify({ token }),
    });

test('guest registrations require Turnstile and stop at five per address', async () => {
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
    delete process.env.V2_VISITOR_TOKENS_ENABLED;
    assert.equal((await registerGuest(request('valid'))).status, 404);
    process.env.V2_VISITOR_TOKENS_ENABLED = 'true';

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
