/**
 * No error of a failed query or connection holds a value: not in its text, its
 * stack, its fields or its causes (db/client.ts and the drizzle-orm patch).
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { inspect } from 'node:util';

import { type SQL, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';

import { Client, Pool } from '../client.ts';
import { createTestDatabase } from './harness.ts';

const VALUE = 'marker_value';
const host = process.env.PGHOST ?? 'localhost';
const port = process.env.PGPORT ?? '5433';

const database = await createTestDatabase();
const urlOf = (name: string) =>
    `postgres://${database.runtimeUser}:${database.runtimePassword}@${host}:${port}/${name}`;

test.after(async () => {
    await database.adminPool().query(`drop role if exists ${VALUE}`);
    await database.teardown();
});

const rejection = (work: Promise<unknown>): Promise<unknown> =>
    work.then(
        () => assert.fail('the query succeeded'),
        (error: unknown) => error,
    );

/** `error` and each error under it in `cause`. */
const chainOf = (error: unknown): Error[] =>
    error instanceof Error ? [error, ...chainOf(error.cause)] : [];

const holdsNoValue = (error: unknown) => {
    const chain = chainOf(error);

    assert.ok(chain.length > 0);

    for (const link of chain) {
        for (const text of [
            String(link),
            link.stack ?? '',
            JSON.stringify(link),
            inspect(link, { depth: 8, showHidden: true }),
            ...Object.getOwnPropertyNames(link).map((key) => inspect(Reflect.get(link, key))),
        ]) {
            assert.ok(!text.includes(VALUE), text);
        }
    }

    return chain.at(-1) as Error & Record<string, unknown>;
};

const CASES: {
    kind: string;
    query: SQL;
    text: string;
    code: string;
    names?: object;
    says?: RegExp;
}[] = [
    {
        kind: 'a constraint',
        query: sql`insert into probe values (${VALUE})`,
        text: 'insert into probe values ($1)',
        code: '23514',
        names: { schema: 'public', table: 'probe', constraint: 'probe_short' },
    },
    {
        kind: 'no such column',
        query: sql`select missing from probe where mail = ${VALUE}`,
        text: 'select missing from probe where mail = $1',
        code: '42703',
        says: /"missing"/,
    },
    {
        kind: 'no such table, named by a param',
        query: sql`select ${VALUE}::regclass`,
        text: 'select $1::regclass',
        code: '42P01',
    },
    {
        kind: 'a refused permission',
        query: sql`delete from probe where mail = ${VALUE}`,
        text: 'delete from probe where mail = $1',
        code: '42501',
        says: /table probe/,
    },
    {
        kind: 'a refused role, named by a param',
        query: sql`select set_config('role', ${VALUE}, false)`,
        text: "select set_config('role', $1, false)",
        code: '42501',
    },
    {
        kind: 'a bad cast',
        query: sql`select ${VALUE}::int`,
        text: 'select $1::int',
        code: '22P02',
    },
    {
        kind: 'a lost connection',
        query: sql`select pg_terminate_backend(pg_backend_pid()), ${VALUE}::text`,
        text: 'select pg_terminate_backend(pg_backend_pid()), $1::text',
        code: '57P01',
    },
    {
        kind: 'a statement timeout',
        query: sql`select pg_sleep(5), ${VALUE}::text`,
        text: 'select pg_sleep(5), $1::text',
        code: '57014',
    },
];

test('a failed query gives no value away', async (t) => {
    await database
        .adminPool()
        .query(
            'create table probe (mail text constraint probe_short check (length(mail) < 5)); grant insert, select on probe to public; ' +
                `create role ${VALUE}`,
        );

    const pool = new Pool({
        connectionString: urlOf(database.databaseName),
        statement_timeout: 200,
        max: 1,
    });

    pool.on('error', holdsNoValue);
    t.after(() => pool.end());

    for (const { kind, query, text, code, names, says } of CASES) {
        const forms: [string, () => Promise<unknown>][] = [
            ['drizzle', () => drizzle(pool).execute(query)],
            ['a promise', () => pool.query(text, [VALUE])],
            ['a prepared statement', () => pool.query({ name: kind, text, values: [VALUE] })],
            [
                'a callback',
                () =>
                    new Promise((resolve, reject) => {
                        pool.query(text, [VALUE], (error, result) =>
                            error ? reject(error) : resolve(result),
                        );
                    }),
            ],
        ];

        for (const [form, run] of forms) {
            await t.test(`${kind}, through ${form}`, async () => {
                const thrown = await rejection(run());
                const error = holdsNoValue(thrown);

                assert.equal(error.code, code);
                // The jobs print the stack, which shows no cause.
                assert.match((thrown as Error).stack ?? '', new RegExp(`Postgres error ${code}`));
                assert.match(error.message, says ?? /./);

                for (const [name, value] of Object.entries(names ?? {})) {
                    assert.equal(error[name], value);
                }
            });
        }
    }
});

test('a failed connect gives no value away', async (t) => {
    const connectionString = urlOf(VALUE);
    const pool = new Pool({ connectionString });

    t.after(() => pool.end());

    for (const [form, run] of [
        ['drizzle', () => drizzle(pool).execute(sql`select 1`)],
        ['a pool', () => pool.query('select 1')],
        ['a client', () => new Client({ connectionString }).connect()],
    ] as const) {
        await t.test(form, async () => {
            assert.equal(holdsNoValue(await rejection(run())).code, '3D000');
        });
    }
});

test('a connection refused on every address is named by its code', async () => {
    // Node's error for it has no message.
    const refused = Object.assign(new AggregateError([new Error('connect')]), {
        code: 'ECONNREFUSED',
    });
    const client = { query: () => Promise.reject(refused) } as unknown as Pool;
    const error = await rejection(drizzle(client).execute(sql`select 1`));

    assert.match((error as Error).stack ?? '', /ECONNREFUSED/);
});

test("Sentry's event and an unhandled rejection's output hold no value", () => {
    const { stdout, stderr } = spawnSync(
        process.execPath,
        [
            '--no-warnings',
            fileURLToPath(new URL('./error-values-emit.ts', import.meta.url)),
            urlOf(database.databaseName),
            VALUE,
        ],
        { encoding: 'utf8' },
    );

    assert.equal(stdout.match(/"value":"Postgres error 22P02"/g)?.length, 2, stdout + stderr);
    assert.match(stderr, /This error originated either by throwing inside of an async function/);
    assert.ok(!(stdout + stderr).includes(VALUE), stdout + stderr);
});
