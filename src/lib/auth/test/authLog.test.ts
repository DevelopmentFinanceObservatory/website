/** A database error in a sign-in reaches neither the log nor the answer whole. */
import assert from 'node:assert/strict';
import test from 'node:test';

import { betterAuth } from 'better-auth';
import { APIError, createAuthEndpoint } from 'better-auth/api';
import { DrizzleQueryError } from 'drizzle-orm/errors';

import { authErrors, authLogger } from '../authLog.ts';

const VALUE = 'ana@example.org';

const refused = () =>
    new DrizzleQueryError(
        'insert into "user" ("email") values ($1)',
        [VALUE],
        Object.assign(new Error(`Failing row contains (${VALUE}).`), {
            severity: 'ERROR',
            code: '23505',
        }),
    );

const auth = betterAuth({
    baseURL: 'http://site.test',
    secret: 'x'.repeat(40),
    logger: authLogger,
    onAPIError: authErrors,
    plugins: [
        {
            id: 'probe',
            endpoints: {
                thrown: createAuthEndpoint('/thrown', { method: 'GET' }, async () => {
                    throw refused();
                }),
                logged: createAuthEndpoint('/logged', { method: 'GET' }, async (ctx) => {
                    ctx.context.logger.error('the user was not made', refused());
                    throw new APIError('BAD_REQUEST', { message: 'try again' });
                }),
            },
        },
    ],
});

test('a database error is logged by its class and code', async (t) => {
    const lines: unknown[] = [];

    for (const level of ['error', 'warn'] as const) {
        t.mock.method(console, level, (...args: unknown[]) => lines.push(...args));
    }

    for (const [path, status] of [
        ['thrown', 500],
        ['logged', 400],
    ] as const) {
        lines.length = 0;
        const response = await auth.handler(new Request(`http://site.test/api/auth/${path}`));

        assert.equal(response.status, status);
        assert.ok(!(await response.text()).includes(VALUE));
        assert.ok(lines.every((line) => typeof line === 'string'));
        assert.match(lines.join('\n'), /DrizzleQueryError[\s\S]*DatabaseError code 23505/);
        assert.ok(!lines.join('\n').includes(VALUE));
    }
});
