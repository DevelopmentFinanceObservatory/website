/**
 * The route dfo-apis asks for a key's account: who may ask
 * (googleServiceToken), what each verdict of the key store answers, and that
 * a store failure is never "unknown key". The key store read itself is
 * covered in src/lib/proxy/test/keyVerifier.test.ts.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose';

import { verifyServiceCaller } from '../../googleServiceToken.ts';
import type { KeyVerdict } from '../../proxy/keyVerifier.ts';
import { createIntrospection, introspectionSettings } from '../introspection.ts';

const AUDIENCE = 'https://site.example';
const ACCOUNT = 'apis@project.iam.gserviceaccount.com';
const SETTINGS = { audience: AUDIENCE, accounts: new Set([ACCOUNT]) };
const HASH = 'a'.repeat(43);

const VALID: KeyVerdict = {
    kind: 'valid',
    keyId: 'key-1',
    accountId: 'user-1',
    rateLimit: null,
    accountDailyLimit: null,
    dailyLimit: null,
    expiresAt: null,
};

const ask = async (
    verdict: KeyVerdict,
    { caller = 'allowed', body = JSON.stringify({ hash: HASH }), enabled = true } = {},
) => {
    const looked: string[] = [];
    const response = await createIntrospection({
        settings: () => SETTINGS,
        verifyCaller: async () => caller as 'allowed' | 'refused' | 'unavailable',
        keysEnabled: () => enabled,
        lookup: async (hash) => {
            looked.push(hash);

            return verdict;
        },
        subject: (id) => `subject:${id}`,
    })(new Request(`${AUDIENCE}/introspect`, { method: 'POST', body }));

    assert.equal(response.headers.get('cache-control'), 'no-store');

    return { status: response.status, body: await response.json(), looked };
};

test('a known key answers its account and only the limits set', async () => {
    assert.deepEqual(await ask(VALID), {
        status: 200,
        body: { known: true, key_id: 'key-1', account: 'subject:user-1' },
        looked: [HASH],
    });
    const limited = { ...VALID, rateLimit: 900, accountDailyLimit: 20_000, dailyLimit: 40 };

    assert.deepEqual((await ask(limited)).body, {
        known: true,
        key_id: 'key-1',
        account: 'subject:user-1',
        rate_limit: 900,
        daily_limit: 20_000,
        key_daily_limit: 40,
    });
});

test('an unknown key is told apart from a store that cannot answer', async () => {
    const unknown = await ask({ kind: 'invalid' });

    assert.deepEqual([unknown.status, unknown.body], [200, { known: false }]);
    assert.equal((await ask({ kind: 'unavailable' })).status, 503);
});

test('no key is known while keys are switched off', async () => {
    const { body, looked } = await ask(VALID, { enabled: false });

    assert.deepEqual([body, looked], [{ known: false }, []]);
});

test('a caller that is not dfo-apis, or a malformed body, reads no key', async () => {
    for (const [options, status] of [
        [{ caller: 'refused' }, 401],
        [{ caller: 'unavailable' }, 503],
        [{ body: '{' }, 400],
        [{ body: 'null' }, 400],
        [{ body: JSON.stringify({ hash: 'dfo_k_a-key-itself' }) }, 400],
        [{ body: JSON.stringify({ hash: HASH, pad: 'x'.repeat(2_000) }) }, 400],
    ] as const) {
        const refused = await ask(VALID, options);

        assert.deepEqual([refused.status, refused.looked], [status, []], JSON.stringify(options));
    }
});

test('the route is closed until both settings are present', async () => {
    const both = {
        API_KEY_INTROSPECTION_AUDIENCE: AUDIENCE,
        API_KEY_INTROSPECTION_ACCOUNTS: ` ${ACCOUNT}, `,
    };

    assert.deepEqual(introspectionSettings(both), SETTINGS);
    assert.equal(introspectionSettings({ ...both, API_KEY_INTROSPECTION_AUDIENCE: '' }), null);
    assert.equal(introspectionSettings({ ...both, API_KEY_INTROSPECTION_ACCOUNTS: ' ,' }), null);

    const closed = await createIntrospection({
        settings: () => null,
        verifyCaller: () => assert.fail('the caller was checked'),
        keysEnabled: () => true,
        lookup: () => assert.fail('the key store was read'),
        subject: String,
    })(new Request(AUDIENCE, { method: 'POST' }));

    assert.equal(closed.status, 404);
});

test('only a Google ID token of a listed account for this site is allowed', async () => {
    const { publicKey, privateKey } = await generateKeyPair('RS256');
    const keys = createLocalJWKSet({
        keys: [{ ...(await exportJWK(publicKey)), kid: 'k', alg: 'RS256' }],
    });
    const other = (await generateKeyPair('RS256')).privateKey;
    const bearer = async (claims: Record<string, unknown> = {}, key = privateKey) =>
        `Bearer ${await new SignJWT({
            iss: 'https://accounts.google.com',
            aud: AUDIENCE,
            email: ACCOUNT,
            email_verified: true,
            iat: Math.floor(Date.now() / 1000),
            exp: Math.floor(Date.now() / 1000) + 600,
            ...claims,
        })
            .setProtectedHeader({ alg: 'RS256', kid: 'k' })
            .sign(key)}`;

    assert.equal(await verifyServiceCaller(await bearer(), SETTINGS, keys), 'allowed');

    for (const [name, authorization] of Object.entries({
        none: null,
        basic: 'Basic abc',
        'other signer': await bearer({}, other),
        'other audience': await bearer({ aud: 'https://elsewhere.example' }),
        'other issuer': await bearer({ iss: 'https://issuer.example' }),
        'other account': await bearer({ email: 'person@example.org' }),
        'unverified email': await bearer({ email_verified: false }),
        expired: await bearer({ iat: 1, exp: 2 }),
        'no expiry': await bearer({ exp: undefined }),
    })) {
        assert.equal(await verifyServiceCaller(authorization, SETTINGS, keys), 'refused', name);
    }

    const unreachable = async () => {
        throw new TypeError('fetch failed');
    };

    assert.equal(await verifyServiceCaller(await bearer(), SETTINGS, unreachable), 'unavailable');
});
