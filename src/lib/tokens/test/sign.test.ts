import '../../test/serverModules.ts';

import assert from 'node:assert/strict';
import { generateKeyPairSync, verify } from 'node:crypto';
import test from 'node:test';

const { mintToken, mintLibraryToken, mintDownloadCitationToken } = await import('../sign.ts');
const { issueGuestCookie, guestSubject, GUEST_MAX_AGE } = await import('../guest.ts');
const { userSubject } = await import('../subject.ts');

const key = generateKeyPairSync('ec', { namedCurve: 'P-256' });

process.env.DFO_TOKEN_ISSUER = 'site-test';
process.env.DFO_TOKEN_SIGNING_KEY = JSON.stringify({
    ...key.privateKey.export({ format: 'jwk' }),
    kid: 'website-test',
});
process.env.CALLER_HMAC_KEY = 'test-hmac';

const read = (token: string) => {
    const [header, claims, signature] = token.split('.');

    assert.ok(header && claims && signature);
    assert.deepEqual(JSON.parse(Buffer.from(header, 'base64url').toString()), {
        alg: 'ES256',
        typ: 'JWT',
        kid: 'website-test',
    });
    const raw = Buffer.from(signature, 'base64url');

    assert.equal(raw.length, 64);
    assert.ok(
        verify(
            'sha256',
            Buffer.from(`${header}.${claims}`),
            { key: key.publicKey, dsaEncoding: 'ieee-p1363' },
            raw,
        ),
    );

    return JSON.parse(Buffer.from(claims, 'base64url').toString());
};

test('a session or key owner and an admin with the same id have separate grants in both call orders', () => {
    for (const order of [false, true]) {
        const subject = userSubject('account-1');
        const user = () => read(mintToken({ tier: 'user', sub: subject }, 1_800_000_000_000));
        const admin = () => read(mintLibraryToken(subject));
        const [u, adminToken] = order ? [user(), admin()] : [admin(), user()].reverse();

        assert.equal(u.sub, subject);
        assert.equal(u.scope, 'builds components');
        assert.equal(u.tier, 'user');
        assert.equal(u.aud, 'api.developmentfinance.org');
        assert.equal(u.iss, 'site-test');
        assert.equal(u.iat, 1_800_000_000);
        assert.equal(u.exp - u.iat, 600);
        assert.equal(Buffer.from(u.jti, 'base64url').length, 16);
        assert.equal(u.adr, undefined);
        assert.equal(adminToken.sub, subject);
        assert.equal(adminToken.scope, 'components listed');
        assert.equal(adminToken.tier, 'first-party');
        assert.notEqual(u.jti, adminToken.jti);
    }

    const download = read(mintDownloadCitationToken());

    assert.equal(download.sub, 'website');
    assert.equal(download.scope, 'components');
});

test('the same guest gets its current address, and an expired or altered cookie gives no subject', () => {
    const now = 1_800_000_000_000;
    const value = issueGuestCookie(process.env.CALLER_HMAC_KEY!, now);
    const headers = new Headers({ cookie: `dfo_guest=${value}` });
    const sub = guestSubject(headers, now);

    assert.ok(sub && /^guest_[a-z2-7]{26}$/.test(sub));
    for (const adr of ['ip:' + 'a'.repeat(32), 'ip:' + 'b'.repeat(32)]) {
        const guest = read(mintToken({ tier: 'guest', sub, adr }, now));

        assert.equal(guest.tier, 'guest');
        assert.equal(guest.scope, 'components');
        assert.equal(guest.adr, adr);
        assert.equal(guest.sub, sub);
    }

    assert.equal(guestSubject(headers, now + 1000 * GUEST_MAX_AGE), undefined);
    const altered = value.replace(/^guest_./, value[6] === 'z' ? 'guest_y' : 'guest_z');

    assert.equal(guestSubject(new Headers({ cookie: `dfo_guest=${altered}` }), now), undefined);
});
