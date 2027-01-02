import '../../test/serverModules.ts';

import assert from 'node:assert/strict';
import test from 'node:test';

import { registerStudioGuest } from '../guestRegistration.ts';

process.env.CALLER_HMAC_KEY = 'test-guest-key';
process.env.TRUSTED_PROXY_HOPS = '0';

const { NextRequest } = await import('next/server.js');
const { guestDeps, registerGuest } = await import('../../tokens/issue.ts');
const { studioGuestChallenge, verifiedStudioGuest } = await import('../guestAccess.ts');

test('Studio registration sends one same-origin challenge and reuses the issued identity', async (t) => {
    const env = { ...process.env };
    const deps = { ...guestDeps };
    const keys = [
        'V2_COMPONENTS_ENABLED',
        'V2_VISITOR_TOKENS_ENABLED',
        'CALLER_HMAC_KEY',
        'TURNSTILE_SITE_KEY',
        'TURNSTILE_SECRET_KEY',
    ];
    t.after(() => {
        Object.assign(guestDeps, deps);
        for (const key of keys) {
            if (env[key] === undefined) delete process.env[key];
            else process.env[key] = env[key];
        }
    });
    Object.assign(process.env, {
        V2_COMPONENTS_ENABLED: 'true',
        V2_VISITOR_TOKENS_ENABLED: 'true',
        CALLER_HMAC_KEY: 'test-guest-key',
        TURNSTILE_SITE_KEY: 'site-test',
        TURNSTILE_SECRET_KEY: 'secret-test',
    });
    const incoming = new Headers({ 'x-forwarded-for': '203.0.113.7' });
    assert.deepEqual(studioGuestChallenge(incoming), { siteKey: 'site-test' });
    let challenges = 0;
    let registrations = 0;
    guestDeps.checkTurnstile = async (token) => {
        challenges += 1;

        return token === 'verified';
    };
    guestDeps.hitDaily = async (_caller, limit) => {
        registrations += 1;

        return { allowed: true, limit, remaining: limit - 1, reset: 100 };
    };
    t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
        assert.equal(url, '/api/guest');
        assert.equal(init.method, 'POST');
        assert.equal(init.redirect, 'error');
        assert.ok(typeof init.body === 'string');
        assert.equal(init.credentials, 'same-origin');
        const headers = new Headers(incoming);
        headers.set('host', 'site.test');
        headers.set('origin', 'https://site.test');
        const response = await registerGuest(
            new NextRequest(`https://site.test${url}`, {
                method: init.method,
                body: init.body,
                headers,
            }),
        );
        const cookie = response.headers.get('set-cookie');
        if (cookie) incoming.set('cookie', cookie.split(';')[0]!);

        return response;
    });

    assert.equal(await registerStudioGuest('invalid'), 'failed');
    assert.equal(verifiedStudioGuest(incoming), false);
    assert.equal(await registerStudioGuest('verified'), 'registered');
    assert.equal(verifiedStudioGuest(incoming), true);
    assert.equal(studioGuestChallenge(incoming), undefined);
    assert.equal(await registerStudioGuest('unused'), 'registered');
    assert.equal(challenges, 2);
    assert.equal(registrations, 1);
    incoming.delete('cookie');
    guestDeps.hitDaily = async (_caller, limit) => ({
        allowed: false,
        limit,
        remaining: 0,
        reset: 100,
    });
    assert.equal(await registerStudioGuest('verified'), 'limited');
    assert.equal(verifiedStudioGuest(incoming), false);
    delete process.env.V2_COMPONENTS_ENABLED;
    assert.equal(studioGuestChallenge(new Headers()), undefined);
});
