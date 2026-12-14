import assert from 'node:assert/strict';
import test from 'node:test';

import { checkOriginLines, originsErrorText, originsText } from '../originLines.ts';
import { MAX_ORIGINS, type OriginsError, parseOrigins } from '../origins.ts';

test('lines are stored as the server parser stores them, blank lines skipped', () => {
    const text = ' https://Example.org/ \n\nhttp://localhost:3000\n';

    assert.deepEqual(checkOriginLines(text), {
        ok: true,
        origins: ['https://example.org', 'http://localhost:3000'],
    });
    assert.deepEqual(parseOrigins(['https://Example.org/', 'http://localhost:3000']), {
        ok: true,
        origins: ['https://example.org', 'http://localhost:3000'],
    });
});

test('every faulty line is reported with its own line number', () => {
    const result = checkOriginLines(
        'https://example.org\n\nhttp://example.org\nhttps://example.org/\nhttps://*.example.org',
    );

    assert.equal(result.ok, false);
    assert.deepEqual(!result.ok && result.problems.map((problem) => problem.line), [3, 4, 5]);
    assert.equal(!result.ok && result.message, null);
});

test('an empty or too-long list is a fault of the whole field', () => {
    for (const [text, faulty] of [
        ['', true],
        ['\n  \n', true],
        [Array.from({ length: MAX_ORIGINS }, (_, i) => `https://a${i}.org`).join('\n'), false],
        [Array.from({ length: MAX_ORIGINS + 1 }, (_, i) => `https://a${i}.org`).join('\n'), true],
    ] as const) {
        const result = checkOriginLines(text);

        assert.equal(!result.ok && result.message !== null, faulty, text);
    }
});

test('the field round-trips a stored list', () => {
    const origins = ['https://example.org', 'http://localhost:3000'];

    assert.deepEqual(checkOriginLines(originsText(origins)), { ok: true, origins });
});

test('every parser refusal has its own message', () => {
    const errors: OriginsError[] = [
        { error: 'not_a_list' },
        { error: 'empty' },
        { error: 'too_many', max: MAX_ORIGINS },
        { error: 'invalid', origin: 'https://a.org/x' },
        { error: 'duplicate', origin: 'https://a.org' },
    ];
    const messages = new Set(errors.map(originsErrorText));

    assert.equal(messages.size, 5);
});
