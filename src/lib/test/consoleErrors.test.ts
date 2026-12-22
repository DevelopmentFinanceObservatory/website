/**
 * The server console's format (src/lib/consoleErrors.ts): an error that can
 * quote a stored value prints without it, and any other prints as before.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { format } from 'node:util';

import { hideQuotedValues } from '../consoleErrors.ts';

const VALUE = 'ana@example.org';

const databaseError = () =>
    Object.assign(new Error(`Failing row contains (${VALUE}).`), {
        severity: 'ERROR',
        code: '23505',
        detail: `Key (email)=(${VALUE}) already exists.`,
    });

const parserError = (): unknown => {
    try {
        return JSON.parse(VALUE);
    } catch (error) {
        return error;
    }
};

const ordinary = [
    new Error('plain'),
    Object.assign(new TypeError('fetch failed', { cause: new Error('refused') }), {
        code: 'ECONNREFUSED',
        address: { port: 5432 },
    }),
    new AggregateError([new RangeError('one'), 'two'], 'several'),
    new DOMException('stopped', 'AbortError'),
];

test('the console prints no quoted value and leaves other errors alone', () => {
    const before = ordinary.map((error) => format('failed', error, { error }));

    hideQuotedValues();

    assert.deepEqual(
        ordinary.map((error) => format('failed', error, { error })),
        before,
    );

    for (const error of [
        databaseError(),
        parserError(),
        new Error(`saving ${VALUE}`, { cause: databaseError() }),
        new AggregateError([databaseError()], VALUE),
        Object.assign(new Error('failed'), { original: databaseError() }),
    ]) {
        const text = format('failed', error, { nested: { error } });

        assert.ok(!text.includes(VALUE), text);
        assert.match(text, /code 23505|SyntaxError/);
    }
});
