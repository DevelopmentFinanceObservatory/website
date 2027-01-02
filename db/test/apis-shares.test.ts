import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import test from 'node:test';
import { drizzle } from 'drizzle-orm/node-postgres';

import {
    createOwnedShare,
    ownerShareWrite,
    takeDownUserShares,
    type SharesBackend,
} from '../../src/lib/chat/apisShares.ts';
import { problemReply } from '../../src/lib/test/contractBodies.ts';
import { contractExempt } from '../../src/lib/test/contractReplies.ts';
import { putShareToken, readShareToken } from '../../src/lib/chat/shareTokens.ts';
import { CollectionRefused, writeShareOwners } from '../identity-references.ts';
import { applyMigrations } from '../apply-migrations.ts';
import { user } from '../schema.ts';
import { createTestDatabase } from './harness.ts';

const MIGRATIONS_FOLDER = path.resolve(import.meta.dirname, '../migrations');

type Call = { url: string; method: string; token: string | null };

// The site's cache expiry, which these tests leave to
// src/lib/library/test/chartData.test.ts.
const expire = (): void => {};

// The account's components, whose deletion
// component-accounts.test.ts covers.
const deleteComponents = async (): Promise<void> => {};

// A dfo-apis that answers each call with `answer`, recording the method,
// path, and the write token it was sent.
const backendOf = (answer: (call: Call) => Response | Promise<Response>) => {
    const calls: Call[] = [];
    const backend: SharesBackend = {
        base: 'https://apis.example',
        nameCaller: () => {},
        fetch: async (input, init) => {
            const call = {
                url: String(input).replace('https://apis.example', ''),
                method: init?.method ?? 'GET',
                token: new Headers(init?.headers).get('x-dfo-write-token'),
            };

            calls.push(call);

            return answer(call);
        },
    };

    return { backend, calls };
};

const created = () =>
    Response.json({ id: 'Ab3dEf7h', write_token: 'shw_made', revision: 1 }, { status: 201 });

/**
 * `createOwnedShare` and `ownerShareWrite` against the migrated tables as
 * the runtime role and a stubbed dfo-apis: a signed-in maker's token is kept
 * and sent back on their writes, a guest's is not kept, and a caller with no
 * token, or whose token dfo-apis refuses, gets `not_found`.
 */
test('owner writes to shares held in dfo-apis', async (t) => {
    const database = await createTestDatabase();
    t.after(() => database.teardown());

    await applyMigrations(database.migratorPool(), {
        migrationsFolder: MIGRATIONS_FOLDER,
        runtimeDbUser: database.runtimeUser,
        migratorDbUser: database.migratorUser,
    });

    const db = drizzle(database.runtimePool());

    await db.insert(user).values([
        { id: 'owner', name: 'O', email: 'o@one.org' },
        { id: 'other', name: 'X', email: 'x@one.org' },
    ]);

    const body = { kind: 'canvas' as const, latest: true, title: 'T', cards: [], payload: {} };
    const cleanups = async () =>
        (
            await database
                .runtimePool()
                .query(
                    'select share_id, user_id, write_token, reason from share_cleanup order by share_id',
                )
        ).rows;
    const deletingAt = async (id: string) =>
        (
            await database
                .runtimePool()
                .query<{ deleting_at: Date | null }>(
                    'select deleting_at from "user" where id = $1',
                    [id],
                )
        ).rows[0]?.deleting_at ?? null;
    // Until a statement in this database waits on a lock, for at most 5 seconds.
    const waitForLockWait = async () => {
        const watcher = database.adminPool();
        const until = Date.now() + 5_000;

        while (Date.now() < until) {
            const { rows } = await watcher.query(
                `select 1 from pg_stat_activity
                 where datname = $1 and wait_event_type = 'Lock'`,
                [database.databaseName],
            );

            if (rows.length > 0) {
                return;
            }

            await new Promise((resolve) => setTimeout(resolve, 10));
        }

        throw new Error('no statement waited on a lock');
    };

    await t.test('the mapper receives current share owners without write tokens', async () => {
        const dir = await mkdtemp(path.join(tmpdir(), 'share-owners-'));
        const out = path.join(dir, 'owners.json');
        try {
            await putShareToken(db, {
                shareId: 'OwnTest1',
                userId: 'owner',
                writeToken: 'shw_test',
            });
            const target = { file: out };

            assert.equal(await writeShareOwners(database.runtimePool(), { target }), 1);
            assert.deepEqual(JSON.parse(await readFile(out, 'utf8')), { OwnTest1: 'owner' });
            assert.equal((await stat(out)).mode & 0o777, 0o600);
            await assert.rejects(
                writeShareOwners(database.runtimePool(), { target }),
                CollectionRefused,
            );
        } finally {
            await database
                .runtimePool()
                .query("delete from share_token where share_id = 'OwnTest1'");
            await rm(dir, { recursive: true, force: true });
        }
    });

    await t.test("a signed-in maker's token is kept, and a guest's is not", async () => {
        const { backend } = backendOf(created);

        assert.deepEqual(await createOwnedShare({ db, backend }, 'owner', body), {
            id: 'Ab3dEf7h',
        });
        assert.equal(
            await readShareToken(db, { shareId: 'Ab3dEf7h', userId: 'owner' }),
            'shw_made',
        );

        await database.runtimePool().query('delete from share_token');
        await createOwnedShare({ db, backend }, null, body);
        assert.equal(
            (await database.runtimePool().query('select count(*)::int as n from share_token'))
                .rows[0].n,
            0,
        );
    });

    // dfo-apis' read of a share of `kind`, and its answer to every write.
    const holding =
        (kind: string, write: () => Response = () => Response.json({ id: 'Ab3dEf7h' })) =>
        (call: Call) =>
            call.method === 'GET'
                ? Response.json({
                      id: 'Ab3dEf7h',
                      kind,
                      mode: 'live',
                      title: null,
                      slots: [],
                      payload: null,
                      created_at: '2026-10-28T10:00:00Z',
                  })
                : write();

    await t.test("a switch to snapshot sends the owner's token and keeps it", async () => {
        await putShareToken(db, { shareId: 'Ab3dEf7h', userId: 'owner', writeToken: 'shw_made' });

        const { backend, calls } = backendOf(holding('canvas'));
        const write = { shareId: 'Ab3dEf7h', userId: 'owner' };

        assert.equal(
            await ownerShareWrite({ db, backend, expire }, { ...write, action: 'snapshot' }),
            'done',
        );
        assert.deepEqual(calls, [
            { url: '/api/presentation/shares/Ab3dEf7h', method: 'GET', token: null },
            {
                url: '/api/presentation/shares/Ab3dEf7h/snapshot',
                method: 'POST',
                token: 'shw_made',
            },
        ]);
        assert.equal(await readShareToken(db, write), 'shw_made');
    });

    await t.test(
        'protected writes keep the token unless the share store confirms its loss',
        async (t) => {
            const versionSetting = process.env.V2_VERSIONS_ENABLED;
            process.env.V2_VERSIONS_ENABLED = 'true';
            t.after(() => {
                if (versionSetting === undefined) delete process.env.V2_VERSIONS_ENABLED;
                else process.env.V2_VERSIONS_ENABLED = versionSetting;
            });

            const write = { shareId: 'Ab3dEf7h', userId: 'owner' };
            const metadataPath = '/internal/presentation/shares/Ab3dEf7h';
            for (const [metadata, code, retryable] of [
                [problemReply(404, 'not_found'), null, false],
                [
                    contractExempt(
                        new Response('route missing', { status: 404 }),
                        'An intermediary answered 404 instead of the API.',
                    ),
                    'backend_refused',
                    false,
                ],
                [problemReply(401, 'unauthenticated'), 'unauthenticated', false],
                [problemReply(410, 'version_withdrawn'), 'version_withdrawn', false],
                [problemReply(503, 'service_unavailable'), 'service_unavailable', true],
            ] as const) {
                const { backend, calls } = backendOf(() => metadata);
                const attempt = ownerShareWrite(
                    { db, backend: { ...backend, firstPartyFetch: backend.fetch }, expire },
                    { ...write, action: 'snapshot' },
                );

                if (code === null) assert.equal(await attempt, 'not_found');
                else await assert.rejects(attempt, { code, retryable, status: metadata.status });
                assert.equal(await readShareToken(db, write), 'shw_made');
                assert.deepEqual(calls, [{ url: metadataPath, method: 'GET', token: null }]);
            }

            const { backend, calls } = backendOf((call) =>
                call.method === 'GET'
                    ? Response.json(
                          {
                              id: write.shareId,
                              kind: 'canvas',
                              mode: 'live',
                              title: null,
                              revision: 1,
                              slots: [],
                              payload: null,
                              created_at: '2026-10-28T10:00:00Z',
                          },
                          { headers: { 'cache-control': 'no-store' } },
                      )
                    : Response.json(
                          { id: write.shareId, revision: 2 },
                          { headers: { 'cache-control': 'no-store' } },
                      ),
            );
            assert.equal(
                await ownerShareWrite(
                    { db, backend: { ...backend, firstPartyFetch: backend.fetch }, expire },
                    { ...write, action: 'snapshot' },
                ),
                'done',
            );
            assert.equal(await readShareToken(db, write), 'shw_made');
            assert.deepEqual(calls, [
                { url: metadataPath, method: 'GET', token: null },
                {
                    url: metadataPath + '/snapshot',
                    method: 'POST',
                    token: 'shw_made',
                },
            ]);

            const removal = { shareId: 'Ab3dEf7z', userId: 'owner' };
            for (const [status, code, extra, gone] of [
                [404, 'not_found', {}, false],
                [404, 'not_found', { cause: 'route_missing' }, false],
                [404, 'not_found', { cause: 'frame_unavailable' }, false],
                [404, 'not_found', { cause: 'share_not_found' }, true],
                [403, 'forbidden', {}, false],
                [403, 'forbidden', { cause: 'write_token_invalid' }, true],
            ] as const) {
                await putShareToken(db, { ...removal, writeToken: 'shw_made' });
                const service = backendOf(() => problemReply(status, code, extra)).backend;
                const attempt = ownerShareWrite(
                    { db, backend: { ...service, firstPartyFetch: service.fetch }, expire },
                    { ...removal, action: 'delete' },
                );
                if (!gone) {
                    await assert.rejects(attempt, { status });
                    assert.equal(await readShareToken(db, removal), 'shw_made');
                } else {
                    assert.equal(await attempt, 'not_found');
                    assert.equal(await readShareToken(db, removal), null);
                }
            }
        },
    );

    await t.test(
        'a search or conversation share is not switched, and keeps its token',
        async () => {
            for (const kind of ['search', 'conversation']) {
                const { backend, calls } = backendOf(holding(kind));
                const write = { shareId: 'Ab3dEf7h', userId: 'owner' };

                assert.equal(
                    await ownerShareWrite(
                        { db, backend, expire },
                        { ...write, action: 'snapshot' },
                    ),
                    'unsupported_kind',
                    kind,
                );
                assert.deepEqual(
                    calls.map(({ method }) => method),
                    ['GET'],
                    kind,
                );
                assert.equal(await readShareToken(db, write), 'shw_made', kind);
            }
        },
    );

    await t.test(
        'a switch refused for a reason of its own throws its code and keeps the token',
        async () => {
            // A slot's frame is gone, so dfo-apis cannot pin it: the share stays.
            const { backend } = backendOf(
                holding('canvas', () =>
                    Response.json({ code: 'frame_unavailable', retryable: false }, { status: 404 }),
                ),
            );
            const write = { shareId: 'Ab3dEf7h', userId: 'owner' };

            await assert.rejects(
                ownerShareWrite({ db, backend, expire }, { ...write, action: 'snapshot' }),
                {
                    name: 'SharesError',
                    code: 'frame_unavailable',
                },
            );
            assert.equal(await readShareToken(db, write), 'shw_made');
        },
    );

    await t.test('a caller with no token gets not_found and calls nothing', async () => {
        const { backend, calls } = backendOf(() => new Response(null, { status: 204 }));

        assert.equal(
            await ownerShareWrite(
                { db, backend, expire },
                { shareId: 'Ab3dEf7h', userId: 'other', action: 'delete' },
            ),
            'not_found',
        );
        assert.equal(calls.length, 0);
    });

    await t.test('a delete sends the token, then drops it', async () => {
        const { backend, calls } = backendOf(() => new Response(null, { status: 204 }));
        const write = { shareId: 'Ab3dEf7h', userId: 'owner' };

        assert.equal(
            await ownerShareWrite({ db, backend, expire }, { ...write, action: 'delete' }),
            'done',
        );
        assert.deepEqual(calls, [
            { url: '/api/presentation/shares/Ab3dEf7h', method: 'DELETE', token: 'shw_made' },
        ]);
        assert.equal(await readShareToken(db, write), null);
    });

    await t.test('a token dfo-apis refuses is dropped', async () => {
        for (const [status, code] of [
            [403, 'write_token_invalid'],
            [401, 'write_token_required'],
        ] as const) {
            await putShareToken(db, {
                shareId: 'Ab3dEf7h',
                userId: 'owner',
                writeToken: 'shw_old',
            });

            const { backend } = backendOf(
                holding('canvas', () => Response.json({ code }, { status })),
            );
            const write = { shareId: 'Ab3dEf7h', userId: 'owner' };

            assert.equal(
                await ownerShareWrite({ db, backend, expire }, { ...write, action: 'snapshot' }),
                'not_found',
            );
            assert.equal(await readShareToken(db, write), null, code);
        }
    });

    await t.test('a missing rollback route never proves that the share is gone', async () => {
        const write = { shareId: 'Ab3dEf7h', userId: 'owner' };
        await putShareToken(db, { ...write, writeToken: 'shw_old' });
        const { backend, calls } = backendOf(
            holding('canvas', () => problemReply(404, 'not_found')),
        );
        for (const action of ['delete', 'snapshot'] as const) {
            await assert.rejects(ownerShareWrite({ db, backend, expire }, { ...write, action }), {
                status: 404,
            });
            assert.equal(await readShareToken(db, write), 'shw_old');
        }
        assert.equal(calls[0]?.url, '/api/presentation/shares/Ab3dEf7h');
    });

    await t.test('another refusal throws and keeps the token', async () => {
        await putShareToken(db, { shareId: 'Ab3dEf7h', userId: 'owner', writeToken: 'shw_made' });

        const { backend } = backendOf(() =>
            Response.json({ code: 'service_unavailable', retryable: true }, { status: 503 }),
        );
        const write = { shareId: 'Ab3dEf7h', userId: 'owner' };

        await assert.rejects(
            ownerShareWrite({ db, backend, expire }, { ...write, action: 'delete' }),
            {
                name: 'SharesError',
                code: 'service_unavailable',
            },
        );
        assert.equal(await readShareToken(db, write), 'shw_made');
    });

    await t.test(
        'before an account goes, each of its shares is taken down with its token, a lost token counts as gone, and a failure stops there',
        async () => {
            await database.runtimePool().query('delete from share_token');

            for (const [shareId, userId] of [
                ['Aaaaaaa1', 'owner'],
                ['Aaaaaaa2', 'owner'],
                ['Aaaaaaa3', 'owner'],
                ['Bbbbbbb1', 'other'],
            ]) {
                await putShareToken(db, { shareId, userId, writeToken: `shw_${shareId}` });
            }

            const tokens = async () =>
                (
                    await database
                        .runtimePool()
                        .query<{ share_id: string }>(
                            'select share_id from share_token order by share_id',
                        )
                ).rows.map(({ share_id: id }) => id);

            const missing = backendOf(() => problemReply(404, 'not_found'));
            await assert.rejects(
                takeDownUserShares({ db, backend: missing.backend, deleteComponents }, 'owner'),
                { status: 404 },
            );
            assert.deepEqual(await tokens(), ['Aaaaaaa1', 'Aaaaaaa2', 'Aaaaaaa3', 'Bbbbbbb1']);
            assert.equal(await deletingAt('owner'), null);

            // A repeat DELETE by the original owner succeeds with 204.
            // The second share's token is lost,
            // which leaves nothing to try again, and dfo-apis fails the third.
            const failing = backendOf(({ url }) =>
                url.endsWith('Aaaaaaa1')
                    ? new Response(null, { status: 204 })
                    : url.endsWith('Aaaaaaa2')
                      ? Response.json({ code: 'write_token_invalid' }, { status: 403 })
                      : url.endsWith('Aaaaaaa3')
                        ? Response.json(
                              { code: 'service_unavailable', retryable: true },
                              { status: 503 },
                          )
                        : new Response(null, { status: 204 }),
            );

            await assert.rejects(
                takeDownUserShares({ db, backend: failing.backend, deleteComponents }, 'owner'),
                {
                    name: 'SharesError',
                    code: 'service_unavailable',
                },
            );
            assert.deepEqual(failing.calls, [
                {
                    url: '/api/presentation/shares/Aaaaaaa1',
                    method: 'DELETE',
                    token: 'shw_Aaaaaaa1',
                },
                {
                    url: '/api/presentation/shares/Aaaaaaa2',
                    method: 'DELETE',
                    token: 'shw_Aaaaaaa2',
                },
                {
                    url: '/api/presentation/shares/Aaaaaaa3',
                    method: 'DELETE',
                    token: 'shw_Aaaaaaa3',
                },
            ]);
            assert.deepEqual(await tokens(), ['Aaaaaaa3', 'Bbbbbbb1']);
            // The refused token is kept for an operator, and the stopped
            // deletion lifts its fence, so the owner can share again.
            assert.deepEqual(await cleanups(), [
                {
                    share_id: 'Aaaaaaa2',
                    user_id: 'owner',
                    write_token: 'shw_Aaaaaaa2',
                    reason: 'write_token_invalid',
                },
            ]);
            assert.equal(await deletingAt('owner'), null);

            const { backend, calls } = backendOf(() => new Response(null, { status: 204 }));

            await takeDownUserShares({ db, backend, deleteComponents }, 'owner');
            assert.deepEqual(
                calls.map(({ url }) => url),
                ['/api/presentation/shares/Aaaaaaa3'],
            );
            assert.deepEqual(await tokens(), ['Bbbbbbb1']);
            assert.notEqual(await deletingAt('owner'), null);
        },
    );

    // Until `done` holds, for at most 5 seconds.
    const until = async (done: () => boolean) => {
        const deadline = Date.now() + 5_000;

        while (!done()) {
            assert.ok(Date.now() < deadline, 'timed out');
            await new Promise((resolve) => setTimeout(resolve, 5));
        }
    };
    // A dfo-apis that holds each take-down until `open` is called, then
    // answers it with `answer`.
    const gated = (answer: () => Response) => {
        let open = () => {};
        const opened = new Promise<void>((resolve) => {
            open = resolve;
        });

        return { ...backendOf(async () => opened.then(answer)), open };
    };
    const fenceMicros = async () =>
        BigInt(
            (
                await database.runtimePool().query<{ us: string }>(
                    `select (extract(epoch from deleting_at) * 1e6)::bigint::text as us
                         from "user" where id = 'owner'`,
                )
            ).rows[0]!.us,
        );
    const reset = async () => {
        await database.runtimePool().query('delete from share_token');
        await database.runtimePool().query('delete from share_cleanup');
        await database
            .runtimePool()
            .query(`update "user" set deleting_at = null where id = 'owner'`);
    };

    await t.test(
        'an attempt that fails leaves the fence a later attempt set, which then finishes',
        async () => {
            await reset();
            await putShareToken(db, { shareId: 'Aaaaaaa1', userId: 'owner', writeToken: 'shw_1' });

            const first = gated(() =>
                Response.json({ code: 'service_unavailable', retryable: true }, { status: 503 }),
            );
            const firstRun = takeDownUserShares(
                { db, backend: first.backend, deleteComponents },
                'owner',
            );

            await until(() => first.calls.length === 1);

            const second = gated(() => new Response(null, { status: 204 }));
            const secondRun = takeDownUserShares(
                { db, backend: second.backend, deleteComponents },
                'owner',
            );

            await until(() => second.calls.length === 1);

            const held = await fenceMicros();

            first.open();
            await assert.rejects(firstRun, { code: 'service_unavailable' });
            assert.equal(await fenceMicros(), held);
            assert.equal(
                await putShareToken(db, {
                    shareId: 'Aaaaaaa2',
                    userId: 'owner',
                    writeToken: 'shw_2',
                }),
                false,
            );

            second.open();
            await secondRun;
            assert.equal(await readShareToken(db, { shareId: 'Aaaaaaa1', userId: 'owner' }), null);
        },
    );

    await t.test(
        'an attempt sets its fence afresh before each take-down, and takes down a token stored meanwhile',
        async () => {
            await reset();

            for (const shareId of ['Aaaaaaa1', 'Aaaaaaa2']) {
                await putShareToken(db, { shareId, userId: 'owner', writeToken: `shw_${shareId}` });
            }

            const fences: bigint[] = [];
            const { backend, calls } = backendOf(async ({ url }) => {
                fences.push(await fenceMicros());

                // A token that reached the table past the fence, as one would
                // once a fence lapsed.
                if (url.endsWith('Aaaaaaa1')) {
                    await database.adminPool().query(
                        `insert into share_token (share_id, user_id, write_token)
                             values ('Aaaaaaa9', 'owner', 'shw_Aaaaaaa9')`,
                    );
                }

                return new Response(null, { status: 204 });
            });

            await takeDownUserShares({ db, backend, deleteComponents }, 'owner');
            assert.deepEqual(
                calls.map(({ url, token }) => [url, token]),
                [
                    ['/api/presentation/shares/Aaaaaaa1', 'shw_Aaaaaaa1'],
                    ['/api/presentation/shares/Aaaaaaa2', 'shw_Aaaaaaa2'],
                    ['/api/presentation/shares/Aaaaaaa9', 'shw_Aaaaaaa9'],
                ],
            );
            assert.ok(fences[0]! < fences[1]! && fences[1]! < fences[2]!, String(fences));
            assert.equal(
                (await database.runtimePool().query('select 1 from share_token')).rowCount,
                0,
            );
        },
    );

    await t.test('a fenced account makes no share and calls dfo-apis for none', async () => {
        await reset();
        await database
            .runtimePool()
            .query(`update "user" set deleting_at = now() where id = 'owner'`);

        const { backend, calls } = backendOf(created);

        await assert.rejects(createOwnedShare({ db, backend }, 'owner', body), {
            name: 'SharesError',
            code: 'account_deleting',
            retryable: false,
        });
        assert.equal(calls.length, 0);
    });

    await t.test(
        'a share made once the account is fenced keeps no token and is taken down, or goes to cleanup when that fails',
        async () => {
            await database.runtimePool().query('delete from share_cleanup');
            await database
                .runtimePool()
                .query(`update "user" set deleting_at = null where id = 'owner'`);

            const answering = (takeDown: () => Response) =>
                backendOf((call) => (call.method === 'DELETE' ? takeDown() : created()));

            // The fence is set, uncommitted, when the token insert starts: the
            // insert waits on the user row, then sees the committed fence.
            const fencer = await database.adminPool().connect();

            try {
                await fencer.query('begin');
                await fencer.query(`update "user" set deleting_at = now() where id = 'owner'`);

                const { backend, calls } = answering(() => new Response(null, { status: 204 }));
                const making = assert.rejects(createOwnedShare({ db, backend }, 'owner', body), {
                    code: 'token_not_kept',
                });

                await waitForLockWait();
                await fencer.query('commit');
                await making;
                assert.deepEqual(
                    calls.map(({ method, token }) => [method, token]),
                    [
                        ['POST', null],
                        ['DELETE', 'shw_made'],
                    ],
                );
            } finally {
                fencer.release();
            }

            const { backend } = answering(() =>
                Response.json({ code: 'service_unavailable', retryable: true }, { status: 503 }),
            );

            // With the fence lifted, another user's row holds the id, and the
            // take-down fails.
            await database
                .runtimePool()
                .query(`update "user" set deleting_at = null where id = 'owner'`);
            await putShareToken(db, { shareId: 'Ab3dEf7h', userId: 'other', writeToken: 'shw_x' });
            await assert.rejects(createOwnedShare({ db, backend }, 'owner', body), {
                code: 'token_not_kept',
            });
            assert.equal(await readShareToken(db, { shareId: 'Ab3dEf7h', userId: 'owner' }), null);
            assert.deepEqual(await cleanups(), [
                {
                    share_id: 'Ab3dEf7h',
                    user_id: 'owner',
                    write_token: 'shw_made',
                    reason: 'service_unavailable',
                },
            ]);

            // The row outlives the account.
            await database.runtimePool().query(`delete from "user" where id = 'owner'`);
            assert.equal((await cleanups()).length, 1);
        },
    );
});
