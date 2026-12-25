import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';

import { drizzle } from 'drizzle-orm/node-postgres';

import { applyMigrations } from '../../../../db/apply-migrations.ts';
import { user } from '../../../../db/schema.ts';
import { createTestDatabase } from '../../../../db/test/harness.ts';
import { CACHE, COMPONENT_BASE, componentJson, datasetRef } from '../../test/contractBodies.ts';

// Types only: the modules load after ../../test/serverModules.ts below.
import type { LibraryAdminDeps, LibraryStore } from '../admin.ts';

/**
 * The handlers behind /api/library (../admin.ts) against the migrated tables
 * as the runtime role, with a stand-in dfo-apis that makes and takes down
 * shares, and stand-ins for the session, the caches and `after`. Every
 * artifact here is a snapshot, so no evergreen check calls TypeSafe.
 */

const MIGRATIONS_FOLDER = path.resolve(import.meta.dirname, '../../../../db/migrations');
const SITE = 'https://site.example';
const KEY = (n: number) => `3f2b8c1e-4d5a-4b6c-8d7e-${String(n).padStart(12, '0')}`;

type CreateBody = {
    kind: 'canvas' | 'card';
    latest: boolean;
    title: string | null;
    cards: { component_id: string; revision: number }[];
    payload: unknown;
    write_token: string;
};

let shareCount = 0;

// dfo-apis' share routes: a create answers an id no other create has, and a
// take-down answers `takeDownStatus`.
const fakeApis = () => {
    const created: (CreateBody & { id: string })[] = [];
    const takenDown: { id: string; token: string | null }[] = [];
    const state = { takeDownStatus: 204 };
    const fetcher: typeof fetch = async (input, init) => {
        const url = new URL(String(input));
        const method = init?.method ?? 'GET';

        if (method === 'POST' && url.pathname === '/api/presentation/shares') {
            const body = JSON.parse(String(init?.body)) as CreateBody;
            const id = `Share${String((shareCount += 1)).padStart(3, '0')}`;

            created.push({ ...body, id });

            return Response.json({ id, write_token: body.write_token }, { status: 201 });
        }

        if (method === 'DELETE') {
            takenDown.push({
                id: url.pathname.split('/').at(-1) ?? '',
                token: new Headers(init?.headers).get('x-dfo-write-token'),
            });

            return state.takeDownStatus < 300
                ? new Response(null, { status: state.takeDownStatus })
                : Response.json(
                      { code: 'transient_unavailable', retryable: true },
                      { status: state.takeDownStatus },
                  );
        }

        return Response.json({ code: 'not_found' }, { status: 404 });
    };

    return {
        created,
        takenDown,
        state,
        backend: { base: 'https://apis.example', fetch: fetcher, nameCaller: () => {} },
    };
};

const info = (source: string) => ({
    label: source,
    sourceId: source,
    sourceName: source,
    sourceCount: 1,
    indicatorCount: 1,
    years: { start: '2015', end: '2023' },
    unit: 'US Dollar, millions',
    licence: null,
    dataThrough: '2023',
    lastRefreshed: null,
});

const chart = (id: string, revision: number, source: string) => ({
    kind: 'chart',
    id,
    turn: 1,
    chartType: 'line',
    title: `Chart ${id}`,
    categories: ['2024'],
    series: [{ label: 'Kenya', values: [1] }],
    ref: { component_id: `cmp_${id}`, revision },
    info: info(source),
});

const conversation = (widgets: unknown[]) => ({
    id: 'conv-1',
    sessionId: null,
    title: 'Aid',
    updatedAt: 1,
    messages: [],
    turnCount: 1,
    pinnedIds: [],
    removedIds: [],
    layout: {},
    textCards: [],
    widgets,
});

const CANVAS = [chart('debt', 2, 'IDS'), chart('spend', 3, 'WDI')];

const publishBody = ({
    key,
    title = 'Health ODA',
    slug,
    topics = ['Health'],
    widgets = CANVAS,
}: {
    key: string;
    title?: string;
    slug?: string;
    topics?: string[];
    widgets?: unknown[];
}) => ({
    publishKey: key,
    ...(slug ? { slug } : {}),
    title,
    description: 'Aid to health.',
    topics,
    share: { kind: 'canvas', mode: 'snapshot', conversation: conversation(widgets) },
});

const call = (method: string, route: string, body?: unknown, origin = SITE) =>
    new Request(`${SITE}${route}`, {
        method,
        headers: { host: 'site.example', origin, 'content-type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
    });

const answerOf = async (response: Response) => {
    const text = await response.text();

    return { status: response.status, body: text ? JSON.parse(text) : null };
};

test('library admin handlers', async (t) => {
    const database = await createTestDatabase();

    // src/lib/db's pools end before the database goes.
    t.after(async () => {
        const { closePools } = await import('../../db/index.ts');

        await closePools();
        await database.teardown();
    });

    await applyMigrations(database.migratorPool(), {
        migrationsFolder: MIGRATIONS_FOLDER,
        runtimeDbUser: database.runtimeUser,
        migratorDbUser: database.migratorUser,
    });

    await drizzle(database.runtimePool())
        .insert(user)
        .values({ id: 'admin', name: 'A', email: 'a@one.org' });

    const host = process.env.PGHOST ?? 'localhost';
    const pgPort = process.env.PGPORT ?? '5433';

    process.env.DATABASE_URL = `postgres://${database.runtimeUser}:${database.runtimePassword}@${host}:${pgPort}/${database.databaseName}`;
    process.env.ADMIN_EMAILS = 'a@one.org';

    await import('../../test/serverModules.ts');
    await import('../../test/nextCacheStub.ts');

    const store = await import('../store.ts');
    const admin = await import('../admin.ts');
    const { shownDataCardIds } = await import('../../studio/slotCards.ts');
    const { shareCacheTag } = await import('../../share/cardLoad.ts');
    const sql = database.adminPool();

    await store.addTopic('Health');

    const rowOf = async (slug: string) =>
        (
            await sql.query<{
                id: string;
                share_id: string;
                card_cites: { card?: string; title: string }[];
                withdrawn: boolean;
            }>(
                `select id, share_id, card_cites, withdrawn_at is not null as withdrawn
                 from library_artifact where slug = $1`,
                [slug],
            )
        ).rows[0];
    const rowCount = async () =>
        (await sql.query<{ n: number }>('select count(*)::int as n from library_artifact')).rows[0]
            .n;

    // The real store, with the methods a case names replaced, a stand-in
    // dfo-apis, and a record of what the handlers expire and defer.
    const depsFor = (patch: Partial<LibraryStore> = {}, signedIn = 'a@one.org') => {
        const apis = fakeApis();
        const cleanup: string[] = [];
        const expired: string[] = [];
        const deferred: (() => unknown)[] = [];
        const deps: LibraryAdminDeps = {
            user: async () => ({ id: 'admin', email: signedIn, emailVerified: true }),
            store: { ...store, ...patch },
            shares: () => apis.backend,
            keepForCleanup: async (row) => {
                cleanup.push(row.shareId);
            },
            expireTag: (tag) => expired.push(tag),
            expirePath: (page) => expired.push(page),
            after: (task) => deferred.push(task),
        };

        return { deps, apis, cleanup, expired, deferred };
    };

    let keys = 0;
    const nextKey = () => KEY((keys += 1));

    await t.test('a publish stores the artifact citing the cards its share shows', async () => {
        const { deps, apis, expired, deferred } = depsFor();
        const answer = await answerOf(
            await admin.publish(
                call('POST', '/api/library/artifacts', publishBody({ key: nextKey() })),
                deps,
            ),
        );

        assert.deepEqual(answer, {
            status: 201,
            body: { slug: 'health-oda', title: 'Health ODA', warnings: [] },
        });
        assert.equal(apis.created.length, 1);
        assert.deepEqual(apis.takenDown, []);

        const [share] = apis.created;
        const row = await rowOf('health-oda');

        assert.ok(share && row);
        assert.equal(row.share_id, share.id);

        const shown = shownDataCardIds({
            id: share.id,
            kind: share.kind,
            mode: 'snapshot',
            title: share.title,
            revision: 1,
            slots: share.cards.map((card, index) => ({
                slot: index + 1,
                card: { ...card, frame: null },
            })),
            payload: share.payload as never,
            createdAt: '2026-11-29T10:00:00Z',
        });

        assert.deepEqual(shown, ['debt', 'spend']);
        assert.deepEqual(
            row.card_cites.map(({ card }) => card),
            shown,
        );
        assert.deepEqual(expired, ['/library', '/library/health-oda']);
        assert.equal(deferred.length, 1);
    });

    await t.test(
        'a publish that stores no row takes down the share it made, and only that one',
        async (st) => {
            const quiet = st.mock.method(console, 'error', () => {});
            const keyA = nextKey();

            assert.equal(
                (
                    await admin.publish(
                        call(
                            'POST',
                            '/api/library/artifacts',
                            publishBody({ key: keyA, title: 'Debt service', slug: 'debt' }),
                        ),
                        depsFor().deps,
                    )
                ).status,
                201,
            );

            const withdrawnKey = nextKey();

            assert.equal(
                (
                    await admin.publish(
                        call(
                            'POST',
                            '/api/library/artifacts',
                            publishBody({ key: withdrawnKey, title: 'Gone' }),
                        ),
                        depsFor().deps,
                    )
                ).status,
                201,
            );

            const gone = await rowOf('gone');

            assert.ok(gone);
            assert.notEqual(await store.withdrawArtifact(gone.id, null), 'not_found');

            // An earlier try, a held slug or a missing topic seen at the
            // first read refuses before a share is made, as do cards that
            // differ from the cards the share shows. The first three met only
            // at the insert, as a publish racing another meets them, refuse
            // after.
            const noEarlier = {
                publishTarget: async () => ({ earlier: null, slugHeld: false }),
            };
            const cases: {
                name: string;
                body: ReturnType<typeof publishBody>;
                patch?: Partial<LibraryStore>;
                answer: { status: number; body: Record<string, unknown> };
                shared: boolean;
            }[] = [
                {
                    name: 'the same key again',
                    body: publishBody({ key: keyA, title: 'Debt service', slug: 'debt' }),
                    answer: { status: 200, body: { slug: 'debt', title: 'Debt service' } },
                    shared: false,
                },
                {
                    name: 'the same key, stored while this try ran',
                    body: publishBody({ key: keyA, title: 'Debt service', slug: 'debt' }),
                    patch: noEarlier,
                    answer: {
                        status: 200,
                        body: { slug: 'debt', title: 'Debt service', warnings: [] },
                    },
                    shared: true,
                },
                {
                    name: 'a slug another artifact holds',
                    body: publishBody({ key: nextKey(), slug: 'debt' }),
                    answer: { status: 409, body: { code: 'slug_taken', pointer: '/slug' } },
                    shared: false,
                },
                {
                    name: 'a slug another artifact took while this try ran',
                    body: publishBody({ key: nextKey(), slug: 'debt' }),
                    patch: noEarlier,
                    answer: { status: 409, body: { code: 'slug_taken', pointer: '/slug' } },
                    shared: true,
                },
                {
                    name: 'a withdrawn key',
                    body: publishBody({ key: withdrawnKey, title: 'Gone' }),
                    answer: { status: 409, body: { code: 'artifact_withdrawn' } },
                    shared: false,
                },
                {
                    name: 'a key withdrawn while this try ran',
                    body: publishBody({ key: withdrawnKey, title: 'Gone' }),
                    patch: noEarlier,
                    answer: { status: 409, body: { code: 'artifact_withdrawn' } },
                    shared: true,
                },
                {
                    name: 'an unknown topic',
                    body: publishBody({ key: nextKey(), topics: ['Nope'] }),
                    answer: { status: 400, body: { code: 'request_invalid', pointer: '/topics' } },
                    shared: false,
                },
                {
                    name: 'a topic removed while this try ran',
                    body: publishBody({ key: nextKey(), topics: ['Nope'] }),
                    patch: { listTopics: async () => ['Health', 'Nope'] },
                    answer: { status: 400, body: { code: 'request_invalid', pointer: '/topics' } },
                    shared: true,
                },
                {
                    name: 'cards that differ from the cards the share shows',
                    body: publishBody({
                        key: nextKey(),
                        widgets: [chart('debt', 2, 'IDS'), chart('debt', 4, 'IDS')],
                    }),
                    answer: { status: 409, body: { code: 'cards_mismatch' } },
                    shared: false,
                },
            ];

            for (const one of cases) {
                const before = await rowCount();
                const { deps, apis, expired } = depsFor(one.patch);
                const answer = await answerOf(
                    await admin.publish(call('POST', '/api/library/artifacts', one.body), deps),
                );

                assert.equal(answer.status, one.answer.status, one.name);

                for (const [field, value] of Object.entries(one.answer.body)) {
                    assert.deepEqual(answer.body[field], value, `${one.name}: ${field}`);
                }

                assert.equal(await rowCount(), before, one.name);
                assert.deepEqual(
                    apis.takenDown,
                    apis.created.map(({ id, write_token }) => ({ id, token: write_token })),
                    one.name,
                );
                assert.equal(apis.created.length, one.shared ? 1 : 0, one.name);
                assert.deepEqual(
                    expired,
                    apis.created.map(({ id }) => shareCacheTag(id)),
                    one.name,
                );
            }

            assert.equal(
                quiet.mock.calls.some((one) =>
                    String(one.arguments[0]).includes('publish.cards_mismatch'),
                ),
                true,
            );
        },
    );

    await t.test(
        'a try that meets its own publish stored leaves the shared page up',
        async (st) => {
            const { generateKeyPairSync } = await import('node:crypto');
            const settings = {
                V2_COMPONENTS_ENABLED: 'true',
                V2_COMPONENT_SHARE_WRITES_ENABLED: 'true',
                DFO_TOKEN_ISSUER: SITE,
                DFO_TOKEN_SIGNING_KEY: JSON.stringify({
                    ...generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({
                        format: 'jwk',
                    }),
                    kid: 'library-test',
                }),
            };

            Object.assign(process.env, settings);
            st.after(() => Object.keys(settings).forEach((name) => delete process.env[name]));

            const card = {
                ...COMPONENT_BASE,
                id: 'comp_0000000000000000000000000C',
                kind: 'line',
                title: 'Chart native',
                source: {
                    dataset: datasetRef(`spec_${'a'.repeat(32)}`),
                    version: `cv_${'a'.repeat(32)}`,
                },
            };
            const copy = { ...card, id: 'comp_0000000000000000000000000D' };
            const pages = new Map<string, string>();
            const withdrawn: string[] = [];
            // dfo-apis' components: a page for each idempotency key.
            const fetcher: typeof fetch = async (input, init) => {
                const { pathname } = new URL(String(input));
                const id = pathname.split('/').at(-1)!;
                const sent = init?.body ? JSON.parse(String(init.body)) : null;

                if (init?.method === 'DELETE') {
                    withdrawn.push(id);

                    return new Response(null, {
                        status: 204,
                        headers: { 'cache-control': CACHE.noStore },
                    });
                }

                if (id === card.id) return componentJson(card);
                if (sent?.kind === 'line') return componentJson(copy, { status: 201 });

                const key = new Headers(init?.headers).get('idempotency-key');

                const made = key !== null && !pages.has(key);

                if (made) {
                    pages.set(key, `comp_${String(pages.size + 1).padStart(26, '0')}`);
                }

                return componentJson(
                    {
                        ...COMPONENT_BASE,
                        id: key ? pages.get(key) : id,
                        kind: 'page',
                        title: 'Aid',
                        live: false,
                        items: [copy],
                    },
                    {
                        status: made ? 201 : 200,
                        headers: {
                            etag: '"0e"',
                            // A create and its retry both name the page they made.
                            ...(key && { location: `/v2/components/${pages.get(key)}` }),
                        },
                    },
                );
            };
            const publish = (key: string, patch: Partial<LibraryStore> = {}) => {
                const { deps } = depsFor(patch);

                deps.shares = () => ({ base: SITE, fetch: fetcher, nameCaller: () => {} });

                const native = {
                    ...chart('native', 1, 'IDS'),
                    ref: { component_id: card.id, revision: 1 },
                };

                return admin.publish(
                    call(
                        'POST',
                        '/api/library/artifacts',
                        publishBody({ key, title: 'Native', widgets: [native] }),
                    ),
                    deps,
                );
            };
            const unread = { publishTarget: async () => ({ earlier: null, slugHeld: false }) };
            const key = nextKey();
            const first = await answerOf(await publish(key));

            assert.equal(first.status, 201, JSON.stringify(first.body));

            // The other try read no earlier artifact, made the same page and lost
            // the insert.
            assert.equal((await publish(key, unread)).status, 200);
            assert.equal(pages.size, 1);
            assert.deepEqual(withdrawn, []);

            // A page no artifact holds is still taken down.
            await assert.rejects(
                publish(nextKey(), {
                    insertArtifact: async () => {
                        throw new Error('connection refused');
                    },
                }),
            );
            assert.deepEqual(withdrawn, [[...pages.values()][1]]);
        },
    );

    await t.test('a publish whose insert fails takes its share down and fails', async () => {
        const before = await rowCount();
        const { deps, apis } = depsFor({
            insertArtifact: async () => {
                throw new Error('connection refused');
            },
        });

        await assert.rejects(
            admin.publish(
                call('POST', '/api/library/artifacts', publishBody({ key: nextKey() })),
                deps,
            ),
            /connection refused/,
        );
        assert.equal(await rowCount(), before);
        assert.equal(apis.created.length, 1);
        assert.deepEqual(
            apis.takenDown.map(({ id }) => id),
            apis.created.map(({ id }) => id),
        );
    });

    // The publish's store write fails, and from then on the dfo-apis
    // backend cannot be built, so the take-down fails before any request.
    // The share is recorded for cleanup with that failure as its reason, or,
    // when the record fails too, logged as not recorded; either way the
    // publish fails with its own error.
    for (const recordFails of [false, true]) {
        await t.test(
            `a take-down whose backend cannot be built ${recordFails ? 'is logged when its cleanup record fails' : 'records the share for cleanup'}`,
            async (st) => {
                const quiet = st.mock.method(console, 'error', () => {});
                let broken = false;
                const { deps, apis } = depsFor({
                    insertArtifact: async () => {
                        broken = true;
                        throw new Error('connection refused');
                    },
                });
                const shares = deps.shares;
                const recorded: { shareId: string; reason: string }[] = [];

                deps.shares = (headers) => {
                    if (broken) {
                        throw new Error('backend unavailable');
                    }

                    return shares(headers);
                };
                deps.keepForCleanup = async ({ shareId, reason }) => {
                    if (recordFails) {
                        throw new Error('database unavailable');
                    }

                    recorded.push({ shareId, reason });
                };

                await assert.rejects(
                    admin.publish(
                        call('POST', '/api/library/artifacts', publishBody({ key: nextKey() })),
                        deps,
                    ),
                    /connection refused/,
                );

                const [share] = apis.created;

                assert.ok(share);
                assert.deepEqual(apis.takenDown, []);
                assert.deepEqual(
                    recorded.map(({ shareId, reason }) => [
                        shareId,
                        reason.includes('backend unavailable'),
                    ]),
                    recordFails ? [] : [[share.id, true]],
                );
                assert.deepEqual(
                    quiet.mock.calls
                        .map((one) => one.arguments[0])
                        .filter((line) => String(line).startsWith('share_cleanup')),
                    recordFails ? ['share_cleanup_not_recorded'] : [],
                );
            },
        );
    }

    await t.test('an edit from an older revision answers 409 with the latest text', async () => {
        const { deps } = depsFor();

        await admin.publish(
            call(
                'POST',
                '/api/library/artifacts',
                publishBody({ key: nextKey(), title: 'Edited', slug: 'edited' }),
            ),
            deps,
        );

        const row = await rowOf('edited');

        assert.ok(row);

        const opened = await answerOf(
            await admin.stored(call('GET', `/api/library/artifacts/${row.id}`), row.id, deps),
        );

        assert.equal(opened.status, 200);

        const text = { ...opened.body, description: 'Changed.' };
        // Another edit lands between this one's read and its write.
        const racing = {
            updateArtifact: async (...args: Parameters<typeof store.updateArtifact>) => {
                await store.updateArtifact(
                    row.id,
                    { ...args[1], description: 'Changed meanwhile.' },
                    args[2],
                );

                return store.updateArtifact(...args);
            },
        };
        const revision = opened.body.revision as number;
        const cases: {
            name: string;
            patch?: Partial<LibraryStore>;
            edit: Record<string, unknown>;
            answer: { status: number; code?: string; latest?: Record<string, unknown> };
        }[] = [
            {
                name: 'the revision it was opened at',
                edit: text,
                answer: { status: 200 },
            },
            {
                name: 'the revision before that one',
                edit: { ...text, title: 'Stale' },
                answer: {
                    status: 409,
                    code: 'artifact_changed',
                    latest: { ...text, revision: revision + 1 },
                },
            },
            {
                name: 'a revision another edit moves on from at the write',
                edit: { ...text, title: 'Late', revision: revision + 1 },
                patch: racing,
                answer: {
                    status: 409,
                    code: 'artifact_changed',
                    latest: {
                        ...text,
                        title: 'Late',
                        description: 'Changed meanwhile.',
                        revision: revision + 2,
                    },
                },
            },
        ];

        for (const one of cases) {
            const answer = await answerOf(
                await admin.edit(
                    call('PATCH', `/api/library/artifacts/${row.id}`, one.edit),
                    row.id,
                    depsFor(one.patch).deps,
                ),
            );

            assert.equal(answer.status, one.answer.status, one.name);
            assert.equal(answer.body.code, one.answer.code, one.name);
            assert.deepEqual(answer.body.latest, one.answer.latest, one.name);
        }
    });

    await t.test('a removal takes the share down before it withdraws the row', async () => {
        await admin.publish(
            call(
                'POST',
                '/api/library/artifacts',
                publishBody({ key: nextKey(), title: 'Removed', slug: 'removed' }),
            ),
            depsFor().deps,
        );

        const row = await rowOf('removed');

        assert.ok(row);

        const route = `/api/library/artifacts/${row.id}`;
        const cases: {
            name: string;
            body?: unknown;
            takeDownStatus?: number;
            cleanupFails?: boolean;
            answer: { status: number; code?: string };
            takenDown: boolean;
            withdrawn: boolean;
        }[] = [
            {
                name: 'naming itself as its replacement',
                body: { replacedBy: row.id },
                answer: { status: 400, code: 'replacement_unavailable' },
                takenDown: false,
                withdrawn: false,
            },
            {
                name: 'a share neither taken down nor recorded',
                takeDownStatus: 503,
                cleanupFails: true,
                answer: { status: 502, code: 'transient_unavailable' },
                takenDown: true,
                withdrawn: false,
            },
            {
                name: 'a share taken down',
                answer: { status: 204 },
                takenDown: true,
                withdrawn: true,
            },
            {
                name: 'a second removal',
                answer: { status: 404, code: 'not_found' },
                takenDown: false,
                withdrawn: true,
            },
        ];

        for (const one of cases) {
            const { deps, apis, expired } = depsFor();

            apis.state.takeDownStatus = one.takeDownStatus ?? 204;

            if (one.cleanupFails) {
                deps.keepForCleanup = async () => {
                    throw new Error('connection refused');
                };
            }

            const quiet = t.mock.method(console, 'error', () => {});
            const answer = await answerOf(
                await admin.remove(call('DELETE', route, one.body), row.id, deps),
            );

            quiet.mock.restore();

            assert.equal(answer.status, one.answer.status, one.name);
            assert.equal(answer.body?.code, one.answer.code, one.name);
            assert.deepEqual(
                apis.takenDown.map(({ id }) => id),
                one.takenDown ? [row.share_id] : [],
                one.name,
            );
            assert.equal((await rowOf('removed'))?.withdrawn, one.withdrawn, one.name);

            if (one.answer.status === 204) {
                assert.deepEqual(expired, [
                    shareCacheTag(row.share_id),
                    '/library',
                    '/library/removed',
                ]);
            }
        }
    });

    await t.test(
        'a cache that fails to expire cannot stop a removal settling its share',
        async (st) => {
            const cases = [
                { slug: 'expiry-refused', takeDownStatus: 503, recorded: true },
                { slug: 'expiry-taken', takeDownStatus: 204, recorded: false },
            ];

            for (const one of cases) {
                const { deps, apis, cleanup } = depsFor();

                await admin.publish(
                    call(
                        'POST',
                        '/api/library/artifacts',
                        publishBody({ key: nextKey(), title: one.slug, slug: one.slug }),
                    ),
                    deps,
                );

                const row = await rowOf(one.slug);

                assert.ok(row);

                apis.state.takeDownStatus = one.takeDownStatus;
                deps.expireTag = () => {
                    throw new Error('cache unavailable');
                };

                const warned = st.mock.method(console, 'warn', () => {});
                const answer = await answerOf(
                    await admin.remove(
                        call('DELETE', `/api/library/artifacts/${row.id}`),
                        row.id,
                        deps,
                    ),
                );

                warned.mock.restore();

                assert.equal(answer.status, 204, one.slug);
                assert.deepEqual(cleanup, one.recorded ? [row.share_id] : [], one.slug);
                assert.equal((await rowOf(one.slug))?.withdrawn, true, one.slug);
            }
        },
    );

    await t.test("a withdrawn artifact's replacement is set, changed or refused", async () => {
        const { deps } = depsFor();

        for (const [key, slug] of [
            [nextKey(), 'replaced'],
            [nextKey(), 'successor'],
            [nextKey(), 'retired'],
        ]) {
            await admin.publish(
                call('POST', '/api/library/artifacts', publishBody({ key, title: slug, slug })),
                deps,
            );
        }

        const replaced = await rowOf('replaced');
        const successor = await rowOf('successor');
        const removed = await rowOf('retired');

        assert.ok(replaced && successor && removed);
        assert.notEqual(await store.withdrawArtifact(replaced.id, null), 'not_found');
        assert.notEqual(await store.withdrawArtifact(removed.id, null), 'not_found');

        const cases: {
            name: string;
            id: string;
            body: unknown;
            patch?: Partial<LibraryStore>;
            answer: { status: number; body: Record<string, unknown> };
        }[] = [
            {
                name: 'an artifact on show',
                id: replaced.id,
                body: { replacedBy: successor.id },
                answer: { status: 200, body: { slug: 'replaced' } },
            },
            {
                name: 'none',
                id: replaced.id,
                body: { replacedBy: null },
                answer: { status: 200, body: { slug: 'replaced' } },
            },
            {
                name: 'no replacedBy',
                id: replaced.id,
                body: {},
                answer: { status: 400, body: { code: 'request_invalid', pointer: '/replacedBy' } },
            },
            {
                name: 'a withdrawn artifact',
                id: replaced.id,
                body: { replacedBy: removed.id },
                answer: {
                    status: 400,
                    body: { code: 'replacement_unavailable', pointer: '/replacedBy' },
                },
            },
            {
                name: 'an artifact withdrawn after the first check',
                id: replaced.id,
                body: { replacedBy: removed.id },
                patch: { isArtifactPublished: async () => true },
                answer: {
                    status: 400,
                    body: { code: 'replacement_unavailable', pointer: '/replacedBy' },
                },
            },
            {
                name: 'for an artifact on show',
                id: successor.id,
                body: { replacedBy: null },
                answer: { status: 404, body: { code: 'not_found' } },
            },
        ];

        for (const one of cases) {
            const answer = await answerOf(
                await admin.replace(
                    call('PUT', `/api/library/artifacts/${one.id}/replacement`, one.body),
                    one.id,
                    depsFor(one.patch).deps,
                ),
            );

            assert.equal(answer.status, one.answer.status, one.name);

            for (const [field, value] of Object.entries(one.answer.body)) {
                assert.deepEqual(answer.body[field], value, `${one.name}: ${field}`);
            }
        }
    });

    await t.test('only an admin on this site reaches a handler', async () => {
        const cases: { name: string; signedIn: string; origin: string; status: number }[] = [
            {
                name: 'another site',
                signedIn: 'a@one.org',
                origin: 'https://evil.example',
                status: 403,
            },
            { name: 'not an admin', signedIn: 'b@one.org', origin: SITE, status: 404 },
        ];

        for (const one of cases) {
            const { deps, apis } = depsFor({}, one.signedIn);
            const answer = await admin.publish(
                call('POST', '/api/library/artifacts', publishBody({ key: nextKey() }), one.origin),
                deps,
            );

            assert.equal(answer.status, one.status, one.name);
            assert.equal(apis.created.length, 0, one.name);
        }
    });
});
