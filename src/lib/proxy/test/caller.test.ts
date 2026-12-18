/**
 * `caller.ts`: which X-Forwarded-For entry names the client, the digest it
 * becomes, the settings it reads, what dfo-apis is sent, and that a
 * client-sent x-dfo-caller never survives.
 */
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import test from 'node:test';

import {
    apisCallerFor,
    applyApisCaller,
    assertTrustedHops,
    CALLER_HEADER,
    callerConfig,
    clientAddress,
    countedBucket,
    foldAddress,
    limiterBucket,
    limiterKeyFor,
    requestSurface,
    resolveAccountCaller,
    resolveCaller,
    setCaller,
    trustedHops,
} from '../caller.ts';

const KEY = 'test-key';
const digest = (ip: string) =>
    `ip:${createHmac('sha256', KEY).update(ip).digest('hex').slice(0, 32)}`;

test('resolveCaller: 0 hops takes the rightmost entry', () => {
    assert.equal(
        resolveCaller('1.1.1.1, 2.2.2.2, 3.3.3.3', { key: KEY, hops: 0 }),
        digest('3.3.3.3'),
    );
});

test('resolveCaller: each hop moves one entry left', () => {
    assert.equal(
        resolveCaller('1.1.1.1, 2.2.2.2, 3.3.3.3', { key: KEY, hops: 1 }),
        digest('2.2.2.2'),
    );
    assert.equal(
        resolveCaller('1.1.1.1,2.2.2.2,3.3.3.3', { key: KEY, hops: 2 }),
        digest('1.1.1.1'),
    );
});

test('resolveCaller: a client-prepended entry does not change the caller', () => {
    assert.equal(
        resolveCaller('6.6.6.6, 3.3.3.3', { key: KEY, hops: 0 }),
        resolveCaller('3.3.3.3', { key: KEY, hops: 0 }),
    );
});

test('resolveCaller: the digest is 32 hex characters and keyed', () => {
    const caller = resolveCaller('2001:db8::1', { key: KEY, hops: 0 });

    assert.match(caller ?? '', /^ip:[0-9a-f]{32}$/);
    assert.notEqual(caller, resolveCaller('2001:db8::1', { key: 'other', hops: 0 }));
});

// The digest's input is the cross-service contract: dfo-apis hashes the same
// string for a caller that reaches it directly: by /64 on v1 routes and by
// /56 on v2 routes (dfo-apis's `fold_address`).
for (const [address, prefix, preimage] of [
    ['2001:db8:1:2:aaaa::1', 64, '2001:db8:1:2::/64'],
    ['2001:db8::1', 64, '2001:db8:0:0::/64'],
    ['::ffff:203.0.113.7', 64, '203.0.113.7'],
    ['203.0.113.7', 64, '203.0.113.7'],
    ['2001:db8:1:2ff::1', 56, '2001:db8:1:200::/56'],
    ['2001:db8:1:2aa:ffff::1', 56, '2001:db8:1:200::/56'],
    ['::ffff:203.0.113.7', 56, '203.0.113.7'],
    ['203.0.113.7', 56, '203.0.113.7'],
] as const) {
    test(`resolveCaller: ${address} at /${prefix} is digested as ${preimage}`, () => {
        const bucket = prefix === 56 ? countedBucket : limiterBucket;

        assert.equal(resolveCaller(address, { key: KEY, hops: 0 }, bucket), digest(preimage));
    });
}

for (const [address, prefix, folded] of [
    ['2001:db8:1:2ff::1', 56, '2001:db8:1:200::/56'],
    ['2001:db8:abcd:12ff:1::', 56, '2001:db8:abcd:1200::/56'],
    ['2001:db8:abcd:12ff:1::', 48, '2001:db8:abcd:0::/48'],
    ['2001:db8:abcd:12ff:1::', 52, '2001:db8:abcd:1000::/52'],
    ['fe80::1%eth0', 56, 'fe80:0:0:0::/56'],
    ['203.0.113.7', 56, '203.0.113.7'],
    ['::ffff:cb00:7107', 56, '203.0.113.7'],
    ['local', 56, 'local'],
    ['not-an-address', 56, 'not-an-address'],
    ['2001:db8::zz', 56, '2001:db8::zz'],
] as const) {
    test(`foldAddress: ${address} at /${prefix} folds to ${folded}`, () => {
        assert.equal(foldAddress(address, prefix), folded);
    });
}

test('foldAddress: a prefix outside 1 to 64 is refused', () => {
    for (const prefix of [0, 65, 128, 56.5]) {
        assert.throws(() => foldAddress('2001:db8::1', prefix), RangeError, String(prefix));
    }
});

test('resolveCaller: a chain shorter than the hops gives no caller', () => {
    assert.equal(resolveCaller('3.3.3.3', { key: KEY, hops: 1 }), undefined);
});

test('resolveCaller: a missing, empty or non-IP entry gives no caller', () => {
    assert.equal(resolveCaller(null, { key: KEY, hops: 0 }), undefined);
    assert.equal(resolveCaller('', { key: KEY, hops: 0 }), undefined);
    assert.equal(resolveCaller('1.1.1.1, ', { key: KEY, hops: 0 }), undefined);
    assert.equal(resolveCaller('unknown', { key: KEY, hops: 0 }), undefined);
    assert.equal(resolveCaller('1.1.1.1:443', { key: KEY, hops: 0 }), undefined);
});

test('callerConfig: reads the key and defaults hops to 0', () => {
    assert.deepEqual(callerConfig({ CALLER_HMAC_KEY: KEY }), { key: KEY, hops: 0 });
    assert.deepEqual(callerConfig({ CALLER_HMAC_KEY: KEY, TRUSTED_PROXY_HOPS: '2' }), {
        key: KEY,
        hops: 2,
    });
});

test('callerConfig: refuses a missing key', () => {
    assert.ok('problem' in callerConfig({}));
    assert.ok('problem' in callerConfig({ CALLER_HMAC_KEY: '' }));
});

test('callerConfig: refuses hops that are not a non-negative integer', () => {
    for (const hops of ['-1', '1.5', 'two']) {
        assert.ok('problem' in callerConfig({ CALLER_HMAC_KEY: KEY, TRUSTED_PROXY_HOPS: hops }));
    }
});

test('setCaller: replaces a client-sent value', () => {
    const headers = new Headers({ [CALLER_HEADER]: 'ip:spoofed' });

    setCaller(headers, 'ip:real');
    assert.equal(headers.get(CALLER_HEADER), 'ip:real');
});

test('setCaller: with no caller, drops a client-sent value', () => {
    const headers = new Headers({ [CALLER_HEADER]: 'ip:spoofed' });

    setCaller(headers, undefined);
    assert.equal(headers.has(CALLER_HEADER), false);
});

test('clientAddress: a client-prepended entry does not change the address', () => {
    assert.equal(clientAddress('6.6.6.6, 3.3.3.3', 0), clientAddress('3.3.3.3', 0));
    assert.equal(
        clientAddress('6.6.6.6, 2.2.2.2, 3.3.3.3', 1),
        clientAddress('2.2.2.2, 3.3.3.3', 1),
    );
    assert.equal(clientAddress('6.6.6.6, 3.3.3.3', 0), '3.3.3.3');
});

test('clientAddress: a missing, short or non-IP entry gives no address', () => {
    assert.equal(clientAddress(null, 0), undefined);
    assert.equal(clientAddress('3.3.3.3', 1), undefined);
    assert.equal(clientAddress('unknown', 0), undefined);
});

test('trustedHops: defaults to 0 and refuses a non-integer', () => {
    assert.equal(trustedHops({}), 0);
    assert.equal(trustedHops({ TRUSTED_PROXY_HOPS: '2' }), 2);
    assert.ok(typeof trustedHops({ TRUSTED_PROXY_HOPS: 'two' }) === 'object');
});

test('assertTrustedHops: accepts an unset or integer value and throws on any other', () => {
    assert.doesNotThrow(() => assertTrustedHops({}));
    assert.doesNotThrow(() => assertTrustedHops({ TRUSTED_PROXY_HOPS: ' 2 ' }));
    assert.throws(
        () => assertTrustedHops({ TRUSTED_PROXY_HOPS: 'two' }),
        /TRUSTED_PROXY_HOPS is not a non-negative integer: two/,
    );
    assert.throws(() => assertTrustedHops({ TRUSTED_PROXY_HOPS: '-1' }));
    assert.throws(() => assertTrustedHops({ TRUSTED_PROXY_HOPS: '1.5' }));
});

test('limiterKeyFor: keys on the client address, or local when there is none', () => {
    const key = limiterKeyFor(1, () => assert.fail('logged'));

    assert.equal(key('1.1.1.1, 2.2.2.2, 3.3.3.3'), '2.2.2.2');
    assert.equal(key(null), 'local');
    assert.equal(key('not-an-ip'), 'local');
});

test('limiterKeyFor: a malformed TRUSTED_PROXY_HOPS logs once and keys as local', () => {
    const logged: string[] = [];
    const key = limiterKeyFor(trustedHops({ TRUSTED_PROXY_HOPS: 'two' }), (message) =>
        logged.push(message),
    );

    assert.equal(key('1.1.1.1, 2.2.2.2'), 'local');
    assert.equal(key('3.3.3.3'), 'local');
    assert.equal(logged.length, 1);
    assert.match(logged[0] ?? '', /TRUSTED_PROXY_HOPS is not a non-negative integer: two/);
});

for (const [address, bucket] of [
    ['2001:db8:1:2:aaaa::1', '2001:db8:1:2::/64'],
    ['2001:db8:1:2:bbbb:cccc:dddd:eeee', '2001:db8:1:2::/64'],
    ['2001:db8::1', '2001:db8:0:0::/64'],
    ['fe80::1%eth0', 'fe80:0:0:0::/64'],
    ['::ffff:203.0.113.7', '203.0.113.7'],
    ['::ffff:cb00:7107', '203.0.113.7'],
    ['203.0.113.7', '203.0.113.7'],
    ['local', 'local'],
]) {
    test(`limiterBucket: ${address} counts as ${bucket}`, () => {
        assert.equal(limiterBucket(address), bucket);
    });
}

const API_ENV = { DFO_CALLER_PRINCIPAL: 'secret', CALLER_HMAC_KEY: KEY, TRUSTED_PROXY_HOPS: '1' };

test('apisCallerFor: sends the principal and the caller digest', () => {
    const caller = apisCallerFor(API_ENV, () => assert.fail('logged'));

    assert.deepEqual(caller('1.1.1.1, 2.2.2.2'), {
        principal: 'secret',
        caller: digest('1.1.1.1'),
    });
    assert.deepEqual(caller('2.2.2.2'), { principal: 'secret', caller: undefined });
});

test('apisCallerFor: without DFO_CALLER_PRINCIPAL sends neither and logs once', () => {
    for (const principal of [undefined, '', ' ']) {
        const logged: string[] = [];
        const caller = apisCallerFor({ ...API_ENV, DFO_CALLER_PRINCIPAL: principal }, (message) =>
            logged.push(message),
        );

        assert.deepEqual(caller('1.1.1.1, 2.2.2.2'), {});
        assert.deepEqual(caller('1.1.1.1, 2.2.2.2'), {});
        assert.equal(logged.length, 1);
        assert.match(logged[0] ?? '', /DFO_CALLER_PRINCIPAL is unset/);
    }
});

test('apisCallerFor: a principal without a usable key or hops goes alone and logs once', () => {
    for (const env of [
        { ...API_ENV, CALLER_HMAC_KEY: undefined },
        { ...API_ENV, TRUSTED_PROXY_HOPS: 'two' },
    ]) {
        const logged: string[] = [];
        const caller = apisCallerFor(env, (message) => logged.push(message));

        assert.deepEqual(caller('1.1.1.1, 2.2.2.2'), { principal: 'secret' });
        assert.deepEqual(caller('1.1.1.1, 2.2.2.2'), { principal: 'secret' });
        assert.equal(logged.length, 1);
    }
});

// The digest's input is the cross-service contract, as the address's is.
test('resolveAccountCaller: user: and 32 hex of HMAC-SHA-256 over "user:" and the account id', () => {
    const caller = resolveAccountCaller('acct-1', { key: KEY, hops: 0 });

    assert.equal(
        caller,
        `user:${createHmac('sha256', KEY).update('user:acct-1').digest('hex').slice(0, 32)}`,
    );
    assert.match(caller, /^user:[0-9a-f]{32}$/);
    assert.notEqual(caller, resolveAccountCaller('acct-2', { key: KEY, hops: 0 }));
    assert.notEqual(caller, resolveAccountCaller('acct-1', { key: 'other', hops: 0 }));
});

test('apisCallerFor: an account named by the proxy goes in place of the address', () => {
    const named = apisCallerFor({ DFO_CALLER_PRINCIPAL: 'p', CALLER_HMAC_KEY: KEY });

    assert.deepEqual(named('2.2.2.2', 'user:abc'), { principal: 'p', caller: 'user:abc' });
    assert.deepEqual(named('2.2.2.2'), { principal: 'p', caller: digest('2.2.2.2') });
});

test('requestSurface: website only for a same-origin fetch', () => {
    const surfaces = Object.fromEntries(
        [undefined, 'same-origin', 'same-site', 'cross-site', 'none', 'SAME-ORIGIN'].map((site) => [
            String(site),
            requestSurface(new Headers(site === undefined ? {} : { 'sec-fetch-site': site })),
        ]),
    );

    assert.deepEqual(surfaces, {
        undefined: 'api',
        'same-origin': 'website',
        'same-site': 'api',
        'cross-site': 'api',
        none: 'api',
        'SAME-ORIGIN': 'api',
    });
});

test('requestSurface: without Sec-Fetch-Site, the Referer host, then the Origin host, decides', () => {
    const surface = (headers: Record<string, string>) =>
        requestSurface(new Headers({ host: 'developmentfinance.org', ...headers }));

    // Own host, with ports and case ignored.
    assert.equal(surface({ referer: 'https://developmentfinance.org/data?q=x' }), 'website');
    assert.equal(surface({ referer: 'https://DevelopmentFinance.org:443/data' }), 'website');
    assert.equal(
        requestSurface(
            new Headers({ host: 'localhost:3000', referer: 'http://localhost:3000/data' }),
        ),
        'website',
    );
    // A foreign Referer is api, whatever the Origin says.
    assert.equal(surface({ referer: 'https://blog.example.org/post' }), 'api');
    assert.equal(
        surface({
            referer: 'https://blog.example.org/post',
            origin: 'https://developmentfinance.org',
        }),
        'api',
    );
    assert.equal(surface({ referer: 'https://www.developmentfinance.org/' }), 'api');
    // No usable Referer: the Origin decides.
    assert.equal(surface({ origin: 'https://developmentfinance.org' }), 'website');
    assert.equal(
        surface({ referer: 'not a url', origin: 'https://developmentfinance.org' }),
        'website',
    );
    assert.equal(surface({ origin: 'null' }), 'api');
    assert.equal(surface({ origin: 'https://blog.example.org' }), 'api');
    // Neither, or no Host to compare with.
    assert.equal(surface({}), 'api');
    assert.equal(
        requestSurface(new Headers({ referer: 'https://developmentfinance.org/data' })),
        'api',
    );
});

test('requestSurface: a present Sec-Fetch-Site decides over an own-host Referer', () => {
    for (const site of ['cross-site', 'same-site', 'none']) {
        assert.equal(
            requestSurface(
                new Headers({
                    host: 'developmentfinance.org',
                    'sec-fetch-site': site,
                    referer: 'https://developmentfinance.org/data',
                    origin: 'https://developmentfinance.org',
                }),
            ),
            'api',
        );
    }
});

test('applyApisCaller: the surface goes beside the principal and nowhere else', () => {
    const sent = (caller: Parameters<typeof applyApisCaller>[1]) => {
        // A client's own identity headers never survive.
        const headers = new Headers({
            'x-dfo-caller': 'ip:forged',
            'x-dfo-caller-principal': 'forged',
            'x-dfo-surface': 'studio',
        });

        applyApisCaller(headers, caller, 'website');

        return Object.fromEntries(headers);
    };

    assert.deepEqual(sent({ principal: 'secret', caller: 'ip:abc' }), {
        'x-dfo-caller': 'ip:abc',
        'x-dfo-caller-principal': 'secret',
        'x-dfo-surface': 'website',
    });
    assert.deepEqual(sent({ principal: 'secret' }), {
        'x-dfo-caller-principal': 'secret',
        'x-dfo-surface': 'website',
    });
    assert.deepEqual(sent({}), {});
});
