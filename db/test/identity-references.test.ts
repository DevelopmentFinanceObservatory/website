import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { drizzle } from 'drizzle-orm/node-postgres';
import type { Pool, PoolClient } from 'pg';

import { saveConversation } from '../../src/lib/chat/conversationSave.ts';
import type { SavedConversation } from '../../src/lib/chat/history.ts';
import { pruneForShare } from '../../src/lib/chat/sharePrune.ts';
import { widgetFromComponent } from '../../src/lib/studio/widgets.ts';
import type { ComponentCreated } from '../../src/lib/studio/wire.ts';
import { applyMigrations } from '../apply-migrations.ts';
import {
    CollectionRefused,
    identityDocument,
    outcomeLine,
    targetOf,
    writePart,
    type Trailer,
} from '../identity-references.ts';
import { daySalt, event, share, shareRef, user } from '../schema.ts';
import { createTestDatabase } from './harness.ts';

const MIGRATIONS_FOLDER = path.resolve(import.meta.dirname, '../migrations');
const FIXTURES = path.resolve(import.meta.dirname, '../../src/lib/studio/test/fixtures');

const spec = (digit: string): string => `spec_${digit.repeat(32)}`;
const cv = (digit: string): string => `cv_${digit.repeat(32)}`;

const fixture = (name: string): Record<string, unknown> =>
    JSON.parse(readFileSync(path.join(FIXTURES, name), 'utf8'));

type Line = {
    source: string;
    spec_id: string;
    content_version?: string;
    version_dropped?: true;
    definition?: unknown;
};

const database = async (t: TestContext) => {
    const created = await createTestDatabase();

    t.after(() => created.teardown());
    await applyMigrations(created.migratorPool(), {
        migrationsFolder: MIGRATIONS_FOLDER,
        runtimeDbUser: created.runtimeUser,
        migratorDbUser: created.migratorUser,
    });

    const directory = await mkdtemp(path.join(tmpdir(), 'identity-references-'));

    t.after(() => rm(directory, { recursive: true, force: true }));

    return { ...created, directory };
};

const collect = async (pool: Pool, file: string) => {
    await writePart(pool, { release: 'r1', target: { file } });
    const lines = (await readFile(file, 'utf8'))
        .trimEnd()
        .split('\n')
        .map((line) => JSON.parse(line));

    return {
        header: lines[0],
        references: lines.slice(1, -1) as Line[],
        trailer: lines.at(-1) as Trailer,
    };
};

const pairs = (references: Line[], source: string): string[] =>
    references
        .filter((line) => line.source === source)
        .map(
            (line) =>
                `${line.spec_id} ${line.version_dropped ? 'dropped' : (line.content_version ?? '-')}`,
        )
        .sort();

const saved = (id: string, parts: Record<string, unknown>): SavedConversation =>
    ({
        id,
        sessionId: null,
        title: 'Aid question',
        updatedAt: 1_800_000_000_000,
        messages: [],
        widgets: [],
        turnCount: 1,
        pinnedIds: [],
        removedIds: [],
        layout: {},
        ...parts,
    }) as SavedConversation;

const identity = {
    identity_version: 'spec1',
    shape: { kind: 'stat_var', id: 'dcid1' },
    slots: [],
    entities: { recipient: ['country/KEN'] },
    requested_window: { kind: 'all' },
};

const TYPED = spec('9');

// The card the harness's computed quotient makes: its description cites the
// result, its two inputs and their links.
const quotient = widgetFromComponent({
    ...fixture('event-19-component-unit-change.json'),
    description: undefined,
    payload: {
        ...(fixture('event-19-component-unit-change.json')['payload'] as object),
        description: fixture('descriptions/description-computed-quotient.json')['input'],
    },
} as unknown as ComponentCreated);

test('every stored id is a reference or is reported, and only ids leave', async (t) => {
    const db = await database(t);
    const orm = drizzle(db.runtimePool());

    assert.ok(quotient);

    await orm.insert(user).values({ id: 'user-ana', name: 'Ana', email: 'ana@example.org' });
    await saveConversation(
        orm,
        'user-ana',
        saved('conv-cards', { widgets: [{ ...quotient, turn: 1 }] }),
    );
    await saveConversation(
        orm,
        'user-ana',
        saved('conv-forms', {
            messages: [
                { role: 'user', text: `Why does ${TYPED} "stop" in 2020?\n${spec('1')}` },
                {
                    role: 'agent',
                    // The first card names this dataset at another version.
                    text: `Pick one. See [the data](/api/datasets/${spec('1')}/${cv('6')}).`,
                    chips: [
                        { label: 'Health', choice_id: `${spec('2')}:sector`, spec_id: spec('3') },
                    ],
                    plan: {
                        steps: [{ id: `source_${spec('4')}`, label: 'Fetch' }],
                        choices: [{ choice_id: `decision/source_${spec('4')}`, step_ids: ['s1'] }],
                    },
                },
            ],
            widgets: [
                { id: 'w1', frame: { spec_id: spec('1'), content_version: cv('a') } },
                { id: 'w2', frame: { spec_id: spec('1'), content_version: 'cv_short' } },
                { id: 'w3', frame: { spec_id: 'spec_77b1e4c9aa', content_version: null } },
                { id: 'w4', frame: { spec_id: 'col_abc', content_version: null } },
                { id: 'w5', cardChanges: { spec_id: 'ops_0a1b2c' } },
            ],
            activity: [
                {
                    tools: [
                        {
                            name: 'compute',
                            args: {
                                ids: [spec('5'), `${spec('5')}@${cv('b')}`],
                                by: { [spec('6')]: { scale: 2 } },
                                note: `a "quoted" \\ ${spec('6')}`,
                                link: `/data?spec=${spec('5')}&v=${cv('1')}`,
                                packed: JSON.stringify({
                                    spec_id: spec('5'),
                                    content_version: cv('2'),
                                }),
                                spaced: `{"spec_id": "${spec('5')}", "content_version": "${cv('3')}"}`,
                                input: { spec_id: null, id: spec('5'), content_version: cv('4') },
                                apart: { source_spec_id: spec('5'), at: [{ version: cv('5') }] },
                            },
                        },
                    ],
                },
            ],
        }),
    );

    const canvas = saved('conv-shared', {
        widgets: [{ id: 'w1', frame: { spec_id: spec('7'), content_version: cv('c') } }],
    });

    await orm.insert(share).values([
        {
            id: 'studio01',
            kind: 'conversation',
            mode: 'snapshot',
            title: `Aid ${cv('5')}`,
            data: pruneForShare(canvas, 'conversation'),
        },
        { id: 'search01', kind: 'search', mode: 'live', title: 'aid', data: { query: 'aid' } },
    ]);
    await orm.insert(shareRef).values([
        { shareId: 'search01', partIndex: 0, specId: spec('8'), identity },
        {
            shareId: 'search01',
            partIndex: 1,
            specId: spec('8'),
            contentVersion: cv('d'),
            identity: { ...identity, entities: { recipient: ['Ana Diaz, ana@example.org'] } },
        },
    ]);
    // An id no line names, in the usage log alone and in another column too.
    await orm.insert(event).values({
        name: 'data.view',
        props: {
            specIds: [spec('e'), TYPED, spec('1')],
            contentVersions: [cv('e'), cv('a')],
        },
    });
    await orm.insert(daySalt).values({ day: '2026-12-01', salt: Buffer.from(spec('f')) });

    const file = path.join(db.directory, 'part.jsonl');
    const { header, references, trailer } = await collect(db.runtimePool(), file);
    const [first, second] = [
        `spec_4b1f0c2d9e8a7b6c5d4e3f2a1b0c9d8e cv_0f1e2d3c4b5a69788796a5b4c3d2e1f0`,
        `spec_7a6b5c4d3e2f1a0b9c8d7e6f5a4b3c2d cv_1a2b3c4d5e6f708192a3b4c5d6e7f809`,
    ];
    const conversations = pairs(references, 'conversation.data');

    assert.equal(header.store, 'website');
    assert.deepEqual(
        new Set(conversations),
        new Set([
            first,
            second,
            'ops_3c9e1f7a2b8d4e6f ocv_8d2a6f1c9e3b7a5d',
            // The card's frame, whose version the fixture shortens, and its unit offer.
            'spec_8f3a1c5e9d2b4a7c6e0f1a2b3c4d5e6f dropped',
            'spec_8f3a1c5e9d2b4a7c6e0f1a2b3c4d5e6f -',
            `${spec('1')} ${cv('a')}`,
            `${spec('1')} dropped`,
            `${spec('2')} -`,
            `${spec('3')} -`,
            `${spec('4')} -`,
            `${spec('5')} -`,
            `${spec('5')} ${cv('b')}`,
            `${spec('5')} ${cv('1')}`,
            `${spec('5')} ${cv('2')}`,
            `${spec('5')} ${cv('4')}`,
            `${spec('6')} -`,
            'ops_0a1b2c -',
        ]),
    );
    // The step's name and the choice that names it are two references.
    assert.equal(conversations.filter((pair) => pair === `${spec('4')} -`).length, 2);
    assert.deepEqual(pairs(references, 'share.data'), [`${spec('7')} ${cv('c')}`]);
    assert.deepEqual(pairs(references, 'share_ref'), [`${spec('8')} -`, `${spec('8')} ${cv('d')}`]);
    assert.deepEqual(
        references.flatMap((line) => (line.definition ? [line.definition] : [])),
        [identity],
    );
    assert.deepEqual(trailer.definitions_withheld, [spec('8')]);
    assert.deepEqual(trailer.counts, {
        share_ref: 2,
        'conversation.data': conversations.length + 2,
        'share.data': 1,
    });
    assert.deepEqual(trailer.collections, { 'conversation.data': 1 });
    assert.deepEqual(trailer.other_ids, { 'conversation.data': 1 });
    assert.deepEqual(trailer.text_ids['public.conversation.data']?.unextracted, [TYPED]);
    // The fixture's card frame has a version outside the grammar, which no line holds.
    assert.deepEqual(trailer.unextracted_versions, [
        cv('5'),
        `${spec('1')}@${cv('6')}`,
        `${spec('5')}@${cv('3')}`,
        'spec_8f3a1c5e9d2b4a7c6e0f1a2b3c4d5e6f@cv_2c9a01ff34',
    ]);
    assert.deepEqual(Object.keys(trailer.version_columns).sort(), trailer.unextracted_versions);
    assert.deepEqual(trailer.version_columns[cv('5')], [
        'public.conversation.data',
        'public.share.title',
    ]);
    assert.deepEqual(trailer.usage_log, {
        'event.props': { references: 3, ids: [TYPED, spec('e')], versions: [cv('e')] },
    });
    assert.deepEqual(trailer.text_ids['public.event.props'], { found: 3, occurrences: 3 });

    const line = outcomeLine({ release: 'r1', trailer });

    assert.equal(line['unextracted_versions'], 4);
    assert.deepEqual(line['definitions_withheld'], [spec('8')]);
    assert.ok(!JSON.stringify(line).includes('definition"'));
    assert.deepEqual(trailer.text_ids['public.day_salt.salt']?.unextracted, [spec('f')]);
    assert.equal(trailer.columns['public.__drizzle_migrations.hash']?.treatment, 'ungranted');

    const written = await readFile(file, 'utf8');

    for (const value of [
        'Ana',
        'example.org',
        'Why does',
        'Pick one',
        'conv-',
        'user-ana',
        'studio01',
        'search01',
    ]) {
        assert.ok(!written.includes(value), `the part holds ${value}`);
    }

    // An output that exists is left as it is.
    await assert.rejects(collect(db.runtimePool(), file), CollectionRefused);
    assert.equal(await readFile(file, 'utf8'), written);
});

test('a run that cannot account for the database writes nothing and says why', async (t) => {
    const db = await database(t);
    const admin = db.adminPool();
    const target = path.join(db.directory, 'part.jsonl');

    const refusal = async (named: RegExp, pool = db.runtimePool()) => {
        await assert.rejects(collect(pool, target), (error) => {
            assert.ok(error instanceof CollectionRefused);
            assert.match(error.message, named);

            return true;
        });
        assert.deepEqual(await readdir(db.directory), []);
    };

    await db.migratorPool().query('alter table "feedback" add column "dataset" text');
    await refusal(/public\.feedback\.dataset/);
    await admin.query('alter table "feedback" drop column "dataset"');

    // No grant on the schema: a table there is named all the same.
    await admin.query('create schema "elsewhere" create table "notes" ("body" text)');
    await refusal(/elsewhere\.notes/);
    await admin.query('drop schema "elsewhere" cascade');

    await admin.query(`revoke select on "limit_counter" from "${db.runtimeUser}"`);
    await refusal(/public\.limit_counter\.key/);
    await admin.query(`grant select on "limit_counter" to "${db.runtimeUser}"`);

    // A row policy fails the read, where it could have hidden a row.
    await admin.query('alter table "feedback" enable row level security');
    await assert.rejects(collect(db.runtimePool(), target), { code: '42501' });
    assert.deepEqual(await readdir(db.directory), []);
    await admin.query('alter table "feedback" disable row level security');

    // One count query answered wrong. The document's one id is read either way.
    const orm = drizzle(db.runtimePool());

    await orm.insert(user).values({ id: 'user-ana', name: 'Ana', email: 'ana@example.org' });
    await saveConversation(
        orm,
        'user-ana',
        saved('conv-one', { widgets: [{ id: 'w1', cardChanges: { spec_id: spec('1') } }] }),
    );

    const miscounted = (counted: string, wrong: string) => {
        const pool = db.runtimePool();

        return {
            connect: async () => {
                const client = await pool.connect();

                return new Proxy(client, {
                    get: (held, name) => {
                        const member = held[name as keyof PoolClient] as unknown;

                        if (name === 'query') {
                            return (sql: string) => held.query(sql.replace(counted, wrong));
                        }

                        return typeof member === 'function' ? member.bind(held) : member;
                    },
                });
            },
        } as unknown as Pool;
    };

    await refusal(
        /share_ref read 0, counted 7/,
        miscounted('count(*) AS n FROM public.share_ref', '7 AS n'),
    );
    await refusal(
        /conversation\.data read 1, counted 2/,
        miscounted(
            ') AS n\n    FROM public.conversation t',
            ') + 1 AS n FROM public.conversation t',
        ),
    );

    // A column a source reads is gone.
    await admin.query('alter table "share_ref" rename column "identity" to "slots"');
    await refusal(/public\.share_ref\.slots/);
    await admin.query('alter table "share_ref" rename column "slots" to "identity"');

    assert.equal((await collect(db.runtimePool(), target)).trailer.counts.share_ref, 0);
});

test('a database error is reported by its code, without the value it quotes', async (t) => {
    const db = await database(t);
    const error = await db
        .runtimePool()
        .query("select E'ana@example.org\\n    at ana'::integer")
        .then(
            () => assert.fail('the query should fail'),
            (caught: unknown) => caught,
        );
    const line = outcomeLine({ error });

    assert.equal(line['code'], '22P02');
    assert.ok((line['at'] as string[]).length > 0);
    assert.doesNotMatch(JSON.stringify(line), /\bana\b/);
    assert.equal(outcomeLine({ error: new CollectionRefused('named') })['error'], 'named');
});

test('a part goes to a new object as the runtime service account', async (t) => {
    const db = await database(t);
    const target = targetOf('gs://a-bucket/parts/website.jsonl');
    const requests: { url: URL; init: RequestInit | undefined }[] = [];
    let status = 200;

    const fetchImpl = async (input: string | URL, init?: RequestInit) => {
        const url = new URL(input);

        requests.push({ url, init });

        return url.hostname === 'metadata.google.internal'
            ? Response.json({ access_token: 'held' })
            : new Response('a body naming the bucket', { status });
    };

    assert.ok(target);

    const pool = db.runtimePool();

    await writePart(pool, { release: 'r1', target, fetchImpl });
    // No client stays idle, whose error the pool would log whole.
    assert.equal(pool.totalCount, 0);

    const { url, init } = requests[1]!;
    const body = await (init?.body as Blob).text().catch(() => null);

    assert.equal(url.pathname, '/upload/storage/v1/b/a-bucket/o');
    assert.equal(url.searchParams.get('name'), 'parts/website.jsonl');
    assert.equal(url.searchParams.get('ifGenerationMatch'), '0');
    assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer held');
    assert.equal(body, null, 'the scratch file outlived the run');

    status = 412;
    await assert.rejects(
        writePart(db.runtimePool(), { release: 'r1', target, fetchImpl }),
        CollectionRefused,
    );
});

test('an output is a path or an object, and an identity is a document of names', () => {
    assert.deepEqual(targetOf('gs://bucket/a/b.jsonl'), { bucket: 'bucket', object: 'a/b.jsonl' });
    assert.deepEqual(targetOf('gs://bucket'), null);
    assert.deepEqual(targetOf('gs://bucket/a/'), null);
    assert.deepEqual(targetOf(''), null);

    assert.equal(identityDocument(identity), identity);
    assert.equal(identityDocument({ ...identity, identity_version: 'spec2' }), null);
    assert.equal(identityDocument({ ...identity, note: 'x' }), null);
    assert.equal(identityDocument({ ...identity, slots: [{ property: 'my own words' }] }), null);
    assert.equal(identityDocument([identity]), null);

    // Each arm of the document, and one word where a closed value belongs.
    const full = {
        identity_version: 'spec1',
        shape: {
            kind: 'statvar_schema',
            population_type: 'Aid',
            measurement_denominator: { unresolved: true },
        },
        slots: [{ property: 'sector', binding: { state: 'set', refs: ['a', 'b'] } }],
        entities: { recipient: ['country/KEN'] },
        open_roles: ['origin'],
        facets: {
            measurementMethod: { state: 'value', ref: null },
            unit: {
                state: 'value',
                request: { currency: 'USD', prices: 'constant', base_year: 2023 },
            },
        },
        requested_window: { kind: 'range', start_year: 2016, include: ['partial'] },
    };

    assert.equal(identityDocument(full), full);

    for (const held of [
        { shape: { ...full.shape, note: 'ana' } },
        { shape: 'ana' },
        { slots: [{ property: 'sector', binding: { state: 'ana' } }] },
        { open_roles: ['ana'] },
        { facets: { unit: { state: 'value', request: { currency: 'ana' } } } },
        { requested_window: { kind: 'range', start_year: 5_551_234_567 } },
    ]) {
        assert.equal(identityDocument({ ...full, ...held }), null, JSON.stringify(held));
    }
});

test('the command refuses a run without a release', async (t) => {
    const directory = await mkdtemp(path.join(tmpdir(), 'identity-command-'));

    t.after(() => rm(directory, { recursive: true, force: true }));
    await writeFile(path.join(directory, 'held'), '');

    const run = (...args: string[]) =>
        spawnSync(
            process.execPath,
            [path.resolve(import.meta.dirname, '../collect-identity-references.ts'), ...args],
            { env: { PATH: process.env.PATH, NODE_ENV: 'test' }, encoding: 'utf8' },
        );
    const out = path.join(directory, 'part.jsonl');

    assert.equal(run('--out', out).status, 1);
    assert.equal(run('--release', 'r1').status, 1);
    assert.equal(run('--help').status, 0);

    const unset = run('--release', 'r1', '--out', out);

    assert.equal(unset.status, 1);
    assert.match(unset.stderr, /identity_references_failed.*WEBSITE_DB/);
    assert.deepEqual(await readdir(directory), ['held']);
});
