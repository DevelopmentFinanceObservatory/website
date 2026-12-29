/**
 * Account deletion through the site's own startup hook (src/instrumentation.ts)
 * and Better Auth settings (src/lib/auth/auth.ts), and by plain SQL, as the runtime role on a
 * migrated database, against a stubbed dfo-apis: when a deletion asks it to
 * delete the account's components, and what an unconfirmed deletion leaves in
 * place.
 */
import '../../src/lib/test/serverModules.ts';

import path from 'node:path';
import { createHmac } from 'node:crypto';
import { registerHooks } from 'node:module';
import assert from 'node:assert/strict';
import test from 'node:test';
import { betterAuth } from 'better-auth';
import { drizzle } from 'drizzle-orm/node-postgres';

import { applyMigrations } from '../apply-migrations.ts';
import { account as signIn, session, shareToken, user } from '../schema.ts';
import { createTestDatabase } from './harness.ts';

const SITE = 'http://localhost:3000';
const APIS = 'http://apis.test';
const SECRET = 'a-test-secret-long-enough-for-better-auth';
const ID_TOKEN = `h.${btoa(JSON.stringify({ exp: 4_000_000_000 }))}.s`;
const DELETE_COMPONENTS = 'POST /internal/components/delete-account';

const database = await createTestDatabase();

await applyMigrations(database.migratorPool(), {
    migrationsFolder: path.resolve(import.meta.dirname, '../migrations'),
    runtimeDbUser: database.runtimeUser,
    migratorDbUser: database.migratorUser,
});

// The modules below read these when they load.
for (const name of Object.keys(process.env)) {
    if (/^(WEBSITE_|V2_|API_KEY_INTROSPECTION_|K_SERVICE$|CLOUD_RUN_JOB$)/.test(name))
        delete process.env[name];
}

const { host, port } = database.runtimePool().options;

Object.assign(process.env, {
    NEXT_RUNTIME: 'nodejs',
    DATABASE_URL: `postgres://${database.runtimeUser}:${database.runtimePassword}@${host}:${port}/${database.databaseName}`,
    SEARCH_API_BASE: APIS,
    // The account operations take the workload's own identity, which only a
    // Cloud Run service has.
    K_SERVICE: 'site',
    CALLER_HMAC_KEY: 'test-hmac-key',
    BETTER_AUTH_URL: SITE,
    BETTER_AUTH_SECRET: SECRET,
});

// Error reporting, which needs Next's bundle of the Sentry SDK.
registerHooks({
    resolve: (specifier, context, nextResolve) =>
        specifier === '../sentry.server.config'
            ? { url: 'data:text/javascript,', shortCircuit: true }
            : nextResolve(specifier, context),
});

const { register } = await import('../../src/instrumentation.ts');
const { auth } = await import('../../src/lib/auth/auth.ts');
const { recordComponentAccountsServed } = await import('../../src/lib/auth/componentAccounts.ts');
const { closePools } = await import('../../src/lib/db/index.ts');

test.after(async () => {
    await closePools();
    await database.teardown();
});

test('account deletion and the components in dfo-apis', async (t) => {
    t.mock.method(console, 'warn', () => {});
    const logged = t.mock.method(console, 'error', () => {});

    const db = drizzle(database.runtimePool());
    const admin = database.adminPool();

    // What dfo-apis answers a component deletion and a share take-down, and
    // every call it was sent.
    let components = () => Response.json({ withdrawn: 1, cancelled: 0 });
    let share = () => new Response(null, { status: 204 });
    let calls: string[] = [];

    t.mock.method(globalThis, 'fetch', async (input: string | URL, init?: RequestInit) => {
        const url = new URL(input);

        if (url.origin !== APIS) return new Response(ID_TOKEN);

        const call = `${init?.method} ${url.pathname}`;

        calls.push(call);

        return call === DELETE_COMPONENTS ? components() : share();
    });

    const start = async (setting: 'true' | 'false') => {
        process.env.V2_COMPONENT_ACCOUNTS_ENABLED = setting;
        await register();
    };
    const records = async () =>
        (await admin.query('select id, first_served_at::text as at from component_accounts_served'))
            .rows;
    // An account signed in a moment ago, with one share.
    const account = async (id: string) => {
        await db.insert(user).values({ id, name: id, email: `${id}@one.test` });
        await db.insert(session).values({
            id: `session-${id}`,
            token: `token-${id}`,
            userId: id,
            expiresAt: new Date(Date.now() + 3_600_000),
            updatedAt: new Date(),
        });
        await db
            .insert(signIn)
            .values({ id, accountId: id, providerId: 'github', userId: id, updatedAt: new Date() });
        await db
            .insert(shareToken)
            .values({ shareId: `share_${id}`.slice(-8), userId: id, writeToken: `shw_${id}` });
    };
    const remove = async (id: string, site: Pick<typeof auth, 'handler'> = auth) => {
        calls = [];

        const token = `token-${id}`;
        const signature = createHmac('sha256', SECRET).update(token).digest('base64');
        const response = await site.handler(
            new Request(`${SITE}/api/auth/delete-user`, {
                method: 'POST',
                headers: {
                    origin: SITE,
                    'content-type': 'application/json',
                    'x-dfo-client-ip': '203.0.113.7',
                    cookie: `better-auth.session_token=${encodeURIComponent(`${token}.${signature}`)}`,
                },
                body: '{}',
            }),
        );

        const text = await response.text();

        return { status: response.status, code: text && JSON.parse(text).code };
    };
    const removeBySql = (id: string) =>
        database.runtimePool().query('delete from "user" where id = $1', [id]);
    const kept = async (id: string) =>
        (
            await admin.query(
                `select (select count(*)::int from "user" where id = $1 and deleting_at is null) as accounts,
                        (select count(*)::int from share_token where user_id = $1) as shares,
                        (select count(*)::int from session where user_id = $1) as sessions,
                        (select count(*)::int from account where user_id = $1) as providers`,
                [id],
            )
        ).rows[0];

    await t.test('a database never served with the setting on asks for no components', async () => {
        await start('false');
        await account('never001');

        assert.equal((await remove('never001')).status, 200);
        assert.deepEqual(calls, ['DELETE /api/presentation/shares/never001']);
        assert.deepEqual(await records(), []);

        await account('never002');
        assert.equal((await removeBySql('never002')).rowCount, 1);
    });

    await t.test('a server that cannot write the record does not start', async () => {
        await admin.query('alter table component_accounts_served rename to hidden');

        try {
            await assert.rejects(
                start('true'),
                (error: Error) => (error.cause as { code?: string }).code === '42P01',
            );
        } finally {
            await admin.query('alter table hidden rename to component_accounts_served');
        }
    });

    for (const [does, settings] of [
        ['signs visitor tokens', { V2_VISITOR_TOKENS_ENABLED: 'true' }],
        ['sends API keys on to dfo-apis', { V2_API_KEYS_UPSTREAM_ENABLED: 'true' }],
        [
            'answers for API keys sent to dfo-apis',
            {
                API_KEY_INTROSPECTION_ACCOUNTS: 'apis@example.iam.gserviceaccount.com',
                API_KEY_INTROSPECTION_AUDIENCE: SITE,
            },
        ],
    ] as const) {
        await t.test(`a server that ${does} needs component accounts`, async () => {
            Object.assign(process.env, settings);

            try {
                await assert.rejects(
                    start('false'),
                    new RegExp(`${Object.keys(settings)[0]}.*V2_COMPONENT_ACCOUNTS_ENABLED`),
                );
                assert.deepEqual(await records(), []);
            } finally {
                for (const name of Object.keys(settings)) delete process.env[name];
            }
        });
    }

    await t.test('two servers starting together write one record, which stays', async () => {
        const other = drizzle(database.runtimePool());

        await Promise.all([start('true'), recordComponentAccountsServed(other)]);

        const first = await records();

        assert.equal(first.length, 1);
        await start('true');
        assert.deepEqual(await records(), first);

        for (const change of [
            'delete from component_accounts_served',
            'update component_accounts_served set first_served_at = now()',
        ]) {
            await assert.rejects(database.runtimePool().query(change), { code: '42501' });
        }
    });

    await t.test(
        'with the setting on, a share edited as a component goes down after the components',
        async () => {
            await account('mapped01');

            // dfo-apis refuses the share alone until its page is withdrawn.
            share = () =>
                calls.includes(DELETE_COMPONENTS)
                    ? new Response(null, { status: 204 })
                    : Response.json({ code: 'edit_conflict' }, { status: 409 });

            assert.equal((await remove('mapped01')).status, 200);
            assert.deepEqual(calls, [
                DELETE_COMPONENTS,
                'DELETE /api/presentation/shares/mapped01',
            ]);
            assert.equal((await kept('mapped01')).accounts, 0);
        },
    );

    await t.test(
        'a share that stays up after the components are gone keeps the account, and a repeat finishes',
        async () => {
            await account('repeat01');
            share = () => Response.json({ code: 'service_unavailable' }, { status: 503 });

            assert.deepEqual(await remove('repeat01'), {
                status: 503,
                code: 'SHARES_NOT_REMOVED',
            });
            assert.equal(
                (
                    await admin.query(
                        `select 1 from "user" where id = 'repeat01' and components_deleted_at is not null`,
                    )
                ).rowCount,
                1,
            );
            assert.deepEqual(await kept('repeat01'), {
                accounts: 1,
                shares: 1,
                sessions: 1,
                providers: 1,
            });

            share = () => new Response(null, { status: 204 });
            assert.equal((await remove('repeat01')).status, 200);
            assert.equal((await kept('repeat01')).accounts, 0);
        },
    );

    await t.test(
        'with the setting off again, a refusal keeps the account and its shares, and a later deletion takes the components first',
        async () => {
            await start('false');
            await account('later001');

            for (const [refuse, status, code] of [
                [() => Response.json({ code: 'not_found' }, { status: 404 }), 404, 'not_found'],
                [
                    () => {
                        throw new Error('connection lost');
                    },
                    undefined,
                    undefined,
                ],
            ] as const) {
                components = refuse;
                assert.deepEqual(await remove('later001'), {
                    status: 503,
                    code: 'SHARES_NOT_REMOVED',
                });
                assert.deepEqual([...new Set(calls)], [DELETE_COMPONENTS]);
                assert.deepEqual(logged.mock.calls.at(-1)?.arguments.slice(1), [
                    { cause: 'ComponentAccountError', status, code },
                ]);
                // The database keeps the row from any other delete too.
                await assert.rejects(removeBySql('later001'), { code: '23001' });
                assert.deepEqual(await kept('later001'), {
                    accounts: 1,
                    shares: 1,
                    sessions: 1,
                    providers: 1,
                });
            }

            // A failed query names no account in the log.
            await admin.query('alter table component_accounts_served rename to hidden');

            try {
                assert.equal((await remove('later001')).status, 503);
                const { cause } = logged.mock.calls.at(-1)?.arguments[1] as { cause: string };

                assert.match(cause, /Postgres error 42P01/);
                assert.ok(!cause.includes('later001'), cause);
            } finally {
                await admin.query('alter table hidden rename to component_accounts_served');
            }

            components = () => Response.json({ withdrawn: 1, cancelled: 0 });
            assert.equal((await remove('later001')).status, 200);
            assert.deepEqual(calls, [
                DELETE_COMPONENTS,
                'DELETE /api/presentation/shares/later001',
            ]);
            assert.deepEqual(await kept('later001'), {
                accounts: 0,
                shares: 0,
                sessions: 0,
                providers: 0,
            });
        },
    );

    await t.test(
        'a site that never confirms, as an older image, cannot delete the user row, and a confirmed row goes',
        async () => {
            const older = betterAuth({
                ...auth.options,
                user: {
                    additionalFields: auth.options.user.additionalFields,
                    deleteUser: { enabled: true },
                },
            });

            await account('older001');
            assert.equal((await remove('older001', older)).status, 500);
            // Better Auth deletes these before the user row, each on its own.
            assert.deepEqual(await kept('older001'), {
                accounts: 1,
                shares: 1,
                sessions: 0,
                providers: 0,
            });

            await admin.query(`update "user" set components_deleted_at = now() where id = $1`, [
                'older001',
            ]);
            assert.equal((await removeBySql('older001')).rowCount, 1);
        },
    );
});
