import assert from 'node:assert/strict';
import test from 'node:test';

import { MAX_ORIGIN_LENGTH, MAX_ORIGINS, normaliseOrigin, parseOrigins } from '../origins.ts';

test('an origin is stored as a browser sends it', () => {
    for (const [given, stored] of [
        ['https://example.org', 'https://example.org'],
        ['https://Example.ORG', 'https://example.org'],
        ['https://example.org/', 'https://example.org'],
        ['https://example.org:443', 'https://example.org'],
        ['https://example.org:8443', 'https://example.org:8443'],
        [' https://example.org ', 'https://example.org'],
        ['https://bücher.de', 'https://xn--bcher-kva.de'],
        ['http://localhost', 'http://localhost'],
        ['http://localhost:3000', 'http://localhost:3000'],
        ['http://127.0.0.1:8080', 'http://127.0.0.1:8080'],
    ] as const) {
        assert.equal(normaliseOrigin(given), stored, given);
    }
});

test('anything but a bare https origin, or http on this machine, is refused', () => {
    for (const given of [
        'http://example.org',
        'http://localhost.example.org',
        'ftp://example.org',
        'example.org',
        'https://example.org/path',
        'https://example.org?query',
        'https://example.org#fragment',
        'https://user:pass@example.org',
        'https://*.example.org',
        'https://example.org\\',
        'https:/example.org',
        'null',
        '',
    ]) {
        assert.equal(normaliseOrigin(given), undefined, given);
    }
});

test('a list holds 1 to MAX_ORIGINS distinct origins', () => {
    assert.deepEqual(parseOrigins(['https://a.example', 'http://localhost:3000']), {
        ok: true,
        origins: ['https://a.example', 'http://localhost:3000'],
    });
    assert.deepEqual(parseOrigins('https://a.example'), { ok: false, error: 'not_a_list' });
    assert.deepEqual(parseOrigins([]), { ok: false, error: 'empty' });
    assert.deepEqual(
        parseOrigins(Array.from({ length: MAX_ORIGINS + 1 }, (_, i) => `https://a${i}.example`)),
        { ok: false, error: 'too_many', max: MAX_ORIGINS },
    );
    assert.equal(
        parseOrigins(Array.from({ length: MAX_ORIGINS }, (_, i) => `https://a${i}.example`)).ok,
        true,
    );
    assert.deepEqual(parseOrigins(['https://a.example', 'https://A.example/']), {
        ok: false,
        error: 'duplicate',
        origin: 'https://A.example/',
    });
    assert.deepEqual(parseOrigins(['https://a.example', 7]), {
        ok: false,
        error: 'invalid',
        origin: '7',
    });
});

test('an entry longer than MAX_ORIGIN_LENGTH is refused unparsed', () => {
    // An origin of exactly `length` characters, in labels of 50.
    const origin = (length: number): string => {
        const host = Array.from({ length: 6 }, () => 'a'.repeat(50)).join('.');

        return `https://${host}`.slice(0, length - 4) + '.org';
    };

    assert.equal(normaliseOrigin(origin(MAX_ORIGIN_LENGTH)), origin(MAX_ORIGIN_LENGTH));
    assert.equal(normaliseOrigin(origin(MAX_ORIGIN_LENGTH + 1)), undefined);
});
