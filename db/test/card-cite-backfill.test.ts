import path from 'node:path';
import assert from 'node:assert/strict';
import test from 'node:test';
import { drizzle } from 'drizzle-orm/node-postgres';
import type { Pool } from 'pg';

import { apisCall } from '../../src/lib/apis/call.ts';
import type { SharesBackend } from '../../src/lib/chat/apisShares.ts';
import {
    apisReplies,
    CACHE,
    COMPONENT_BASE,
    componentJson,
    problemReply,
} from '../../src/lib/test/contractBodies.ts';
import { contractExempt, drainViolations } from '../../src/lib/test/contractReplies.ts';
import { applyMigrations } from '../apply-migrations.ts';
import {
    backfillCardCites,
    CONTROL_PATH,
    readCiteRows,
    REFUSED_EVENT,
} from '../card-cite-backfill.ts';
import { createTestDatabase } from './harness.ts';

const MIGRATIONS_FOLDER = path.resolve(import.meta.dirname, '../migrations');

const cite = (title: string) => ({ sources: [title], title, credits: [] });

// A canvas share whose page shows the data cards `ids` in this order, with
// a note between the first two.
const shareOf = (id: string, ids: string[]) => ({
    id,
    kind: 'canvas',
    mode: 'live',
    title: 'Canvas',
    revision: 1,
    slots: ids.map((_, index) => ({
        slot: index + 1,
        card: { component_id: `cmp_${index}`, revision: 1, frame: null },
    })),
    payload: {
        widgets: ids.flatMap((card, index) => [
            { id: card, kind: 'chart', turn: 1, slot: index },
            ...(index === 0 ? [{ id: 'note', kind: 'text', turn: 1, title: 'N', body: 'B' }] : []),
        ]),
    },
    created_at: '2026-11-01T10:00:00Z',
});

const HEALTHY = () =>
    Response.json({ status: 'ok', build: 'abc1234', capability_version: 'presentation-1' });

// dfo-apis answering each share by `answers`, and its health route by
// `control`, recording the shares read.
const backendOf = (
    answers: Record<string, () => Promise<Response> | Response>,
    control: () => Response = HEALTHY,
) => {
    const read: string[] = [];
    const backend: SharesBackend = {
        base: 'https://apis.example',
        nameCaller: () => {},
        fetch: async (input) => {
            const { pathname } = new URL(String(input));

            if (pathname === CONTROL_PATH || pathname === '/v2') {
                return control();
            }

            const id = pathname.split('/')[4] ?? '';

            read.push(id);

            return (await answers[id]?.()) ?? Response.json({ code: 'not_found' }, { status: 404 });
        },
    };

    return { backend, read };
};

const setUp = async (t: test.TestContext) => {
    const database = await createTestDatabase();

    t.after(() => database.teardown());

    await applyMigrations(database.migratorPool(), {
        migrationsFolder: MIGRATIONS_FOLDER,
        runtimeDbUser: database.runtimeUser,
        migratorDbUser: database.migratorUser,
    });

    const admin = database.adminPool();
    const insert = (
        id: string,
        cardCites: unknown[],
        { withdrawn = false, published = '2026-11-01' } = {},
    ) =>
        admin.query(
            `insert into library_artifact
               (id, slug, publish_key, share_id, kind, mode, title, description,
                card_cites, published_at, updated_at, revision, withdrawn_at)
             values ($1, $1, $1, $2, 'canvas', 'live', 'T', 'd', $3::jsonb, $4, '2026-11-05', 3,
                     ${withdrawn ? 'now()' : 'null'})`,
            [id, `Sh${id}`.padEnd(8, '0').slice(0, 8), JSON.stringify(cardCites), published],
        );

    return { admin, runtime: database.runtimePool(), insert };
};

const stored = async (admin: Pool, id: string) =>
    (
        await admin.query<{ card_cites: unknown; updated_at: Date; revision: number }>(
            'select card_cites, updated_at, revision from library_artifact where id = $1',
            [id],
        )
    ).rows[0];

const run = async (runtime: Pool, backend: SharesBackend, write: boolean) => {
    const lines: Record<string, unknown>[] = [];
    const db = drizzle(runtime);
    const code = await backfillCardCites({
        db,
        rows: await readCiteRows(db),
        backend,
        write,
        log: (line) => lines.push(JSON.parse(line)),
    });
    const outcomes = Object.fromEntries(
        lines.flatMap((line) => (line.artifact ? [[line.artifact, line.outcome]] : [])),
    );

    return { code, outcomes, lines };
};

test("a write names each published row's citations by its share's cards, and skips the rest", async (t) => {
    const { admin, runtime, insert } = await setUp(t);

    const skipped = {
        keyed: [{ ...cite('Debt'), card: 'c1' }],
        empty: [],
        mixed: [{ ...cite('Debt'), card: 'c1' }, cite('Spend')],
        fewer: [cite('Debt')],
        dupes: [cite('Debt'), cite('Spend')],
        gone: [cite('Debt')],
        broken: [cite('Debt')],
    };

    await insert('ok', [cite('Debt'), cite('Spend')]);
    await insert('withdrawn', [], { withdrawn: true });

    for (const [id, cites] of Object.entries(skipped)) {
        await insert(id, cites);
    }

    const { backend, read } = backendOf({
        Shok0000: () => Response.json(shareOf('Shok0000', ['c1', 'c2'])),
        Shfewer0: () => Response.json(shareOf('Shfewer0', ['c1', 'c2'])),
        Shdupes0: () => Response.json(shareOf('Shdupes0', ['c1', 'c1'])),
        Shbroken: () => Response.json({ code: 'internal' }, { status: 500 }),
        Shwithdr: () => assert.fail('a withdrawn row is not read'),
    });
    const before = await stored(admin, 'ok');
    const dry = await run(runtime, backend, false);

    assert.equal(dry.outcomes.ok, 'would_write');
    assert.deepEqual(await stored(admin, 'ok'), before);

    read.length = 0;

    const { code, outcomes, lines } = await run(runtime, backend, true);

    assert.deepEqual(outcomes, {
        ok: 'written',
        keyed: 'keyed',
        empty: 'empty',
        mixed: 'mixed',
        fewer: 'count_mismatch',
        dupes: 'duplicate_ids',
        gone: 'share_gone',
        broken: 'unreadable',
    });
    assert.equal(code, 1);
    assert.deepEqual(
        [lines.at(-1)?.faults, lines.at(-1)?.permanent],
        [3, 2],
        'the summary counts the faults apart from the permanent states',
    );
    assert.deepEqual(read.sort(), ['Shbroken', 'Shdupes0', 'Shfewer0', 'Shgone00', 'Shok0000']);
    assert.deepEqual(await stored(admin, 'ok'), {
        card_cites: [
            { ...cite('Debt'), card: 'c1' },
            { ...cite('Spend'), card: 'c2' },
        ],
        updated_at: before?.updated_at,
        revision: before?.revision,
    });

    for (const [id, cites] of Object.entries(skipped)) {
        assert.deepEqual((await stored(admin, id))?.card_cites, cites);
    }

    // A second run finds every written row keyed, and reads no share for it.
    read.length = 0;

    assert.equal((await run(runtime, backend, true)).outcomes.ok, 'keyed');
    assert.equal(read.includes('Shok0000'), false);

    // A run that leaves only permanent states unnamed succeeds.
    await admin.query(`delete from library_artifact where id in ('fewer', 'dupes', 'broken')`);

    const settled = await run(runtime, backend, true);

    assert.deepEqual(
        [settled.code, settled.outcomes.mixed, settled.outcomes.gone],
        [0, 'mixed', 'share_gone'],
    );
});

test('a row whose citations change after they are read is left as the other write made it', async (t) => {
    const { admin, runtime, insert } = await setUp(t);
    const theirs = [cite('Edited'), cite('Spend')];

    await insert('raced', [cite('Debt'), cite('Spend')]);

    const { backend } = backendOf({
        // The row is written while its share is read.
        Shraced0: async () => {
            await admin.query('update library_artifact set card_cites = $1::jsonb where id = $2', [
                JSON.stringify(theirs),
                'raced',
            ]);

            return Response.json(shareOf('Shraced0', ['c1', 'c2']));
        },
    });
    const { code, outcomes } = await run(runtime, backend, true);

    assert.deepEqual([code, outcomes], [1, { raced: 'changed' }]);
    assert.deepEqual((await stored(admin, 'raced'))?.card_cites, theirs);
});

test('only dfo-apis not_found counts as a missing share; any other 404 is retried', async (t) => {
    const { admin, runtime, insert } = await setUp(t);
    const answers: Record<string, () => Response> = {
        Shgone00: () => Response.json({ code: 'not_found' }, { status: 404 }),
        Shproxy0: () => new Response('<html>Not Found</html>', { status: 404 }),
        Shother0: () => Response.json({ code: 'no_route' }, { status: 404 }),
    };
    const ids = { gone: 'Shgone00', proxy: 'Shproxy0', other: 'Shother0' };

    for (const id of Object.keys(ids)) {
        await insert(id, [cite('Debt')]);
    }

    const { backend } = backendOf(answers);
    const { code, outcomes, lines } = await run(runtime, backend, true);

    assert.deepEqual(outcomes, { gone: 'share_gone', proxy: 'unreadable', other: 'unreadable' });
    assert.equal(code, 1);
    assert.equal(lines.at(-1)?.faults, 2);

    for (const id of Object.keys(ids)) {
        assert.deepEqual((await stored(admin, id))?.card_cites, [cite('Debt')]);
    }
});

test('a run whose base URL misses the Presentation API refuses before reading any share', async (t) => {
    const { admin, runtime, insert } = await setUp(t);

    await insert('ok', [cite('Debt'), cite('Spend')]);

    const shares = { Shok0000: () => Response.json(shareOf('Shok0000', ['c1', 'c2'])) };

    // dfo-apis' answer for a path it has no route for, and a proxy's page.
    for (const control of [
        () => Response.json({ code: 'not_found' }, { status: 404 }),
        () => new Response('<html>OK</html>', { status: 200 }),
    ]) {
        const { backend, read } = backendOf(shares, control);
        const { code, lines } = await run(runtime, backend, true);

        assert.equal(code, 1);
        assert.deepEqual(
            lines.map((line) => line.event),
            [REFUSED_EVENT],
        );
        assert.deepEqual(read, []);
        assert.deepEqual((await stored(admin, 'ok'))?.card_cites, [cite('Debt'), cite('Spend')]);
    }

    // A healthy control lets the same run write.
    const { backend } = backendOf(shares);

    assert.deepEqual((await run(runtime, backend, true)).outcomes, { ok: 'written' });
});

test('with components on /v2, the run reads the /v2 service document as its control', async (t) => {
    const { admin, runtime, insert } = await setUp(t);

    await insert('ok', [cite('Debt'), cite('Spend')]);
    await insert('gone', [cite('Debt')]);
    t.mock.method(globalThis, 'fetch', () => assert.fail('the backfill uses its injected backend'));
    process.env.V2_COMPONENTS_ENABLED = 'true';
    t.after(() => delete process.env.V2_COMPONENTS_ENABLED);

    const share = shareOf('Shok0000', ['c1', 'c2']);
    const shares = {
        Shok0000: () =>
            Response.json({
                ...share,
                slots: share.slots.map((slot) => ({ ...slot, served_since: null })),
            }),
        Shgone00: () => problemReply(410, 'version_withdrawn'),
    };
    const service = {
        stability: 'preview',
        formats: ['csv'],
        caps: {},
        limits: { answer_parts: 5, series_page: 200, scope_option_id: '^[a-z_]+$' },
        deprecations: [],
    };
    const document = (body: object) => () =>
        Response.json(body, { headers: { 'cache-control': CACHE.short } });

    // The v1 health answer is no service document, so the run refuses.
    const unmet = backendOf(shares, () => contractExempt(HEALTHY(), 'the v1 health document'));

    assert.equal((await run(runtime, unmet.backend, true)).code, 1);
    assert.deepEqual(unmet.read, []);

    // The control's reply is checked against the contract like any other /v2 reply.
    const broken = backendOf(shares, document({ ...service, stability: undefined }));

    assert.equal((await run(runtime, broken.backend, true)).code, 1);
    assert.deepEqual(
        drainViolations().map(({ operation, kind }) => [operation, kind]),
        [['getService', 'body_schema']],
    );

    const { backend } = backendOf(shares, document(service));
    const reply = apisReplies(backend.fetch);
    const privateReads: string[] = [];
    backend.fetch = async (input, init) => {
        assert.equal(new URL(String(input)).pathname, '/v2');
        return reply(input, init);
    };
    backend.firstPartyFetch = (input, init) => {
        privateReads.push(new URL(String(input)).pathname);
        return apisCall(reply, input, init);
    };

    const { code, outcomes, lines } = await run(runtime, backend, true);

    assert.deepEqual([code, outcomes], [1, { ok: 'written', gone: 'unreadable' }]);
    assert.deepEqual(privateReads.toSorted(), [
        '/internal/presentation/shares/Shgone00',
        '/internal/presentation/shares/Shok0000',
    ]);
    assert.equal(lines.find((line) => line.artifact === 'gone')?.code, 'version_withdrawn');
    assert.deepEqual((await stored(admin, 'gone'))?.card_cites, [cite('Debt')]);
});

test("a component page with an item it cannot show is unreadable by that item's problem", async () => {
    const page = 'comp_00000000000000000000000001';
    const lines: Record<string, unknown>[] = [];
    const code = await backfillCardCites({
        db: { update: () => assert.fail('nothing is written') },
        rows: [{ id: 'native', slug: 'native', shareId: page, cardCites: [cite('Debt')] }],
        backend: {
            base: 'https://apis.example',
            nameCaller: () => {},
            fetch: async (input) =>
                new URL(String(input)).pathname === CONTROL_PATH
                    ? HEALTHY()
                    : componentJson({
                          ...COMPONENT_BASE,
                          id: page,
                          kind: 'page',
                          live: true,
                          items: ['comp_00000000000000000000000002'],
                          problems: [
                              { pointer: '/items/0', code: 'version_withdrawn', action: 'stop' },
                          ],
                      }),
        },
        write: true,
        log: (line) => lines.push(JSON.parse(line)),
    });

    assert.equal(code, 1);
    assert.deepEqual([lines[0]?.outcome, lines[0]?.code], ['unreadable', 'version_withdrawn']);
});
