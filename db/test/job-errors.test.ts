import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { inspect } from 'node:util';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { build } from 'esbuild';

import { describeFailure, failureLine, failureText, ReportedError } from '../job-errors.ts';
import { createTestDatabase } from './harness.ts';

const ROOT = path.resolve(import.meta.dirname, '../..');
const MARKER = 'ana.marker@example.org';

const caught = (work: () => unknown): Promise<unknown> =>
    Promise.resolve()
        .then(work)
        .then(
            () => assert.fail('the work should fail'),
            (error: unknown) => error,
        );

/** Every form a job prints an error in. */
const printed = (error: unknown): string =>
    [failureText(error), failureLine(error), JSON.stringify(describeFailure(error))].join('\n');

test('an error prints its class, code and names, and no stored value', async (t) => {
    const database = await createTestDatabase();

    t.after(() => database.teardown());

    const pool = database.adminPool();
    const db = drizzle(pool);

    await pool.query(
        `create table person (
             email text constraint person_email_key unique,
             name text not null,
             age int constraint person_age_check check (age > 0)
         )`,
    );
    await pool.query('insert into person values ($1, $1, 1)', [MARKER]);

    // Each case's error, and what it prints.
    const cases: [string, () => unknown, string[]][] = [
        [
            'a unique constraint',
            () => pool.query('insert into person values ($1, $1, 1)', [MARKER]),
            ['DatabaseError code 23505', 'schema "public"', 'table "person"', 'person_email_key'],
        ],
        [
            'a null in a row',
            () => pool.query('insert into person values ($1, null, 1)', [`2${MARKER}`]),
            ['DatabaseError code 23502', 'table "person"', 'column "name"'],
        ],
        [
            'a check in a row',
            () => pool.query('insert into person values ($1, $1, -1)', [`3${MARKER}`]),
            ['DatabaseError code 23514', 'person_age_check'],
        ],
        [
            'input syntax, with a line in the form of a frame',
            () => pool.query('select $1::int', [`x\n    at ${MARKER}`]),
            ['DatabaseError code 22P02'],
        ],
        [
            'JSON the database cannot read',
            () => pool.query('select $1::jsonb', ['marker']),
            ['DatabaseError code 22P02'],
        ],
        [
            "drizzle's query and params",
            () => db.execute(sql`insert into person values (${MARKER}, ${MARKER}, 1)`),
            ['DrizzleQueryError', 'DatabaseError code 23505', 'person_email_key'],
        ],
        ["JSON.parse's input", () => JSON.parse(MARKER), ['SyntaxError']],
        [
            'a cause chain and an aggregate',
            async () => {
                const row = await caught(() =>
                    pool.query('insert into person values ($1, $1, 1)', [MARKER]),
                );

                throw new ReportedError('the run failed', {
                    cause: new AggregateError(
                        [row, new TypeError(MARKER), MARKER],
                        `read ${MARKER}`,
                        { cause: new Error(MARKER, { cause: row }) },
                    ),
                });
            },
            ['the run failed', 'AggregateError', 'TypeError', 'person_email_key'],
        ],
    ];

    for (const [name, work, names] of cases) {
        await t.test(name, async () => {
            const error = await caught(work);

            assert.ok(
                inspect(error, { depth: 9 }).includes('marker'),
                'the error quotes the value',
            );

            const text = printed(error);

            assert.ok(!text.includes('marker'), text);
            assert.match(failureText(error), /\n {4}at .+:\d+:\d+/);

            for (const part of names) {
                assert.ok(failureText(error).includes(part), `${part} in ${failureText(error)}`);
            }
        });
    }

    await t.test('a message changed after the stack was taken prints no frame', () => {
        const error = new Error(`x\n    at ${MARKER}`);

        error.message = 'changed';
        assert.ok(!printed(error).includes('marker'));
    });

    await t.test('an error that is its own cause ends', () => {
        const error = new Error(MARKER);

        error.cause = error;
        assert.equal(failureLine(error), 'Error');
    });
});

/** Every command that opens the database, with its arguments. */
const JOBS: Record<string, string[]> = {
    'db/backfill-card-cites.ts': [],
    'db/check-library-shares.ts': [],
    'db/collect-identity-references.ts': ['--release', 'r1', '--out', 'part.jsonl'],
    'db/export-events.ts': [],
    'db/migrate-local.ts': [],
    'db/migrate-shares.ts': [],
    'db/migrate.ts': [],
    'scripts/backfill-card-refs.ts': [],
    'scripts/export-component-owners.ts': ['owners.json'],
    'scripts/share-migration-round-trip.ts': [],
};

test('JOBS lists every command that reaches the database', async () => {
    const files = (
        await Promise.all(
            ['db', 'scripts'].map(async (folder) =>
                (await readdir(path.join(ROOT, folder)))
                    .filter((name) => /\.[cm]?[jt]s$/.test(name))
                    .map((name) => `${folder}/${name}`),
            ),
        )
    ).flat();
    const { metafile } = await build({
        absWorkingDir: ROOT,
        entryPoints: files,
        bundle: true,
        write: false,
        metafile: true,
        outdir: 'out',
        platform: 'node',
        format: 'esm',
        packages: 'external',
        logLevel: 'error',
    });
    const reaches = (file: string, seen = new Set<string>()): boolean => {
        if (seen.has(file)) return false;

        seen.add(file);

        return (metafile.inputs[file]?.imports ?? []).some(
            ({ path: to, external }) =>
                (external && /^(pg|pg-.*|postgres)$/.test(to)) || (!external && reaches(to, seen)),
        );
    };
    const imported = new Set(
        Object.values(metafile.inputs).flatMap(({ imports }) => imports.map(({ path: to }) => to)),
    );

    // A module nothing imports is a command.
    assert.deepEqual(
        files.filter((file) => !imported.has(file) && reaches(file)).sort(),
        Object.keys(JOBS).sort(),
    );
});

test('no job prints a stored value when it fails', { concurrency: 3 }, async (t) => {
    const directory = await mkdtemp(path.join(tmpdir(), 'job-errors-'));

    t.after(() => rm(directory, { recursive: true, force: true }));
    await mkdir(path.join(directory, 'db'));
    await mkdir(path.join(directory, 'scripts/local-stack'), { recursive: true });
    await mkdir(path.join(directory, 'runs/local-stack'), { recursive: true });
    // db/migrate.ts reads its migrations from the directory it runs in.
    await mkdir(path.join(directory, 'db/migrations'));
    await writeFile(
        path.join(directory, 'scripts/local-stack/local.env'),
        'PRESENTATION_SHARE_IMPORT_PRINCIPAL=principal\n',
    );
    await writeFile(
        path.join(directory, 'runs/local-stack/seeded.json'),
        JSON.stringify(
            ['oda_germany_to_kenya_ghana_nigeria', 'kenya_population'].map((name) => ({
                name,
                spec_id: 'spec_1',
                content_version: 'cv_1',
            })),
        ),
    );

    const env = {
        PATH: process.env.PATH,
        NODE_ENV: 'test' as const,
        FAULT_MARKER: MARKER,
        DATABASE_URL: 'postgres://nobody@127.0.0.1:9/none',
        SEARCH_API_BASE: 'http://127.0.0.1:9',
        PRESENTATION_SHARE_IMPORT_PRINCIPAL: 'principal',
        BETTER_AUTH_SECRET: 'secret',
        DFO_APIS_DIR: directory,
        EXPORT_BQ_PROJECT: 'p',
        EXPORT_BQ_DATASET: 'd',
        EXPORT_BQ_LOCATION: 'EU',
        EXPORT_ID_HMAC_KEY: 'key',
    };
    const migrator = {
        WEBSITE_DB_NAME: 'website',
        WEBSITE_MIGRATOR_DB_USER: 'migrator',
        WEBSITE_RUNTIME_DB_USER: 'runtime',
        WEBSITE_DB_INSTANCE_CONNECTION_NAME: 'p:r:i',
    };

    await Promise.all(
        Object.entries(JOBS).flatMap(([job, args]) =>
            ['caught', 'uncaught'].map((kind) =>
                t.test(`${job}, ${kind}`, async () => {
                    const { code, output } = await new Promise<{
                        code: unknown;
                        output: string;
                    }>((resolve) => {
                        execFile(
                            process.execPath,
                            [
                                '--import',
                                path.join(import.meta.dirname, 'job-fault.ts'),
                                path.join(ROOT, job),
                                ...args,
                            ],
                            {
                                cwd: directory,
                                env: {
                                    ...env,
                                    ...(job === 'db/migrate.ts' && migrator),
                                    ...(kind === 'uncaught' && { FAULT_UNCAUGHT: '1' }),
                                },
                                timeout: 60_000,
                            },
                            (error, stdout, stderr) =>
                                resolve({ code: error?.code ?? 0, output: stdout + stderr }),
                        );
                    });

                    assert.equal(code, 1, output);
                    assert.ok(!output.includes('marker'), output);

                    for (const part of ['23505', 'fault_table', 'fault_constraint']) {
                        assert.ok(output.includes(part), `${part} in ${output}`);
                    }
                }),
            ),
        ),
    );
});

test('an error a module logs prints without its text', async () => {
    const { stderr } = await new Promise<{ stderr: string }>((resolve) => {
        execFile(
            process.execPath,
            [
                '--input-type=module',
                '--eval',
                `const log = console.error;
                 const { runJob } = await import(${JSON.stringify(path.join(ROOT, 'db/job-errors.ts'))});
                 await runJob(async () => log('read failed', { error: new TypeError('${MARKER}') }));`,
            ],
            (_error, _stdout, stderr) => resolve({ stderr }),
        );
    });

    assert.match(stderr, /read failed[^]*TypeError/);
    assert.ok(!stderr.includes('marker'), stderr);
});
