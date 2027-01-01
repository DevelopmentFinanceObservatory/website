import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { eq, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import type { SavedConversation } from '../../src/lib/chat/history.ts';
import {
    claimSessionOwner,
    deleteSavedConversation,
    saveConversation,
    sessionOwners,
} from '../../src/lib/chat/conversationSave.ts';
import { applyMigrations } from '../apply-migrations.ts';
import { type EraseInHarness, eraseConversations, eraseInHarness } from '../conversation-erase.ts';
import { conversation, studioSessionOwner, user } from '../schema.ts';
import { createTestDatabase, migrationsWhere } from './harness.ts';

const saved = (id: string, sessionId: string): SavedConversation => ({
    id,
    sessionId,
    title: 'Aid question',
    updatedAt: 1_800_000_000_000,
    messages: [],
    widgets: [],
    turnCount: 1,
    pinnedIds: [],
    removedIds: [],
    layout: {},
});

/** A harness holding `stored`, in which a turn of each of `running` runs. */
const harnessOf = (stored: Set<string>, running: Set<string>) => {
    const erase: EraseInHarness = async (ids, dryRun) => {
        const held = ids.filter((id) => stored.has(id));
        const erased = held.filter((id) => !running.has(id));

        if (!dryRun) {
            erased.forEach((id) => stored.delete(id));
        }

        return {
            erased,
            absent: ids.filter((id) => !stored.has(id) && !held.includes(id)),
            busy: held.filter((id) => running.has(id)),
        };
    };

    return erase;
};

test('each deleted conversation is erased, and no other', async (t) => {
    const database = await createTestDatabase();
    t.after(() => database.teardown());

    await applyMigrations(database.migratorPool(), {
        migrationsFolder: path.resolve(import.meta.dirname, '../migrations'),
        runtimeDbUser: database.runtimeUser,
        migratorDbUser: database.migratorUser,
    });

    const db = drizzle(database.runtimePool());
    const pending = async () =>
        (
            await db
                .select({ id: studioSessionOwner.agentSessionId })
                .from(studioSessionOwner)
                .where(sql`${studioSessionOwner.erasedAt} is null`)
        )
            .map(({ id }) => id)
            .sort();

    await db.insert(user).values([
        { id: 'user-ana', name: 'Ana', email: 'ana@example.org' },
        { id: 'user-ben', name: 'Ben', email: 'ben@example.org' },
    ]);
    await saveConversation(db, 'user-ana', saved('conv-account', 'of-account'));
    await saveConversation(db, 'user-ben', saved('conv-kept', 'kept'));
    await saveConversation(db, 'user-ben', saved('conv-deleted', 'deleted'));
    // Another account's copy of a share names the owner's harness conversation.
    await db.insert(user).values({ id: 'user-cai', name: 'Cai', email: 'cai@example.org' });
    await saveConversation(db, 'user-cai', saved('conv-copy', 'deleted'));
    // Deleted before the website recorded deletions, with a turn still running.
    await saveConversation(db, 'user-ben', saved('conv-past', 'running'));
    await db.delete(user).where(eq(user.id, 'user-ana'));
    await deleteSavedConversation(db, 'user-ben', 'conv-deleted');
    await db.delete(conversation).where(eq(conversation.id, 'conv-past'));

    // A turn just claimed it, and the page's first save is on its way.
    await claimSessionOwner(db, 'fresh', 'user-ben');

    const stored = new Set(['deleted', 'of-account', 'running', 'kept', 'fresh', 'guest']);
    const running = new Set(['running']);
    const refused = new Set<string>();
    const harness = harnessOf(stored, running);
    const run = async (apply: boolean) => {
        const { counts } = await eraseConversations(
            db,
            async (ids, dryRun) => {
                assert.ok(!ids.some((id) => refused.has(id)), 'the harness failed');

                return harness(ids, dryRun);
            },
            { apply },
        );

        return counts;
    };
    const dayPasses = () =>
        db.update(studioSessionOwner).set({
            queuedAt: sql`${studioSessionOwner.queuedAt} - interval '1 day'`,
            unsavedAt: sql`${studioSessionOwner.unsavedAt} - interval '1 day'`,
        });
    const none = { due: 0, unsaved: 0, erased: 0, absent: 0, busy: 0, failed: 0 };

    assert.deepEqual(await run(false), { ...none, due: 4, unsaved: 3, erased: 3, busy: 1 });
    assert.equal(stored.size, 6);
    assert.deepEqual(await sessionOwners(db, 'deleted'), ['user-ben']);

    // Unsaved ones wait for a second run, and a turn starts the wait again.
    assert.deepEqual(await run(true), { ...none, due: 1, unsaved: 3, erased: 1 });
    await dayPasses();
    await claimSessionOwner(db, 'fresh', 'user-ben');

    // One the harness cannot erase holds up no other.
    refused.add('of-account');
    assert.deepEqual(await run(true), {
        ...none,
        due: 3,
        unsaved: 1,
        erased: 1,
        busy: 1,
        failed: 1,
    });
    await saveConversation(db, 'user-ben', saved('conv-fresh', 'fresh'));
    assert.deepEqual([...stored].sort(), ['fresh', 'guest', 'kept', 'running']);
    // The proxy refuses a turn of a conversation nobody owns.
    assert.deepEqual(await sessionOwners(db, 'running'), [null]);
    assert.deepEqual(await sessionOwners(db, 'fresh'), ['user-ben']);

    // A tab whose save comes too late keeps its document, as a fork.
    await saveConversation(db, 'user-ben', saved('conv-late', 'running'));

    const [late] = await db.select().from(conversation).where(eq(conversation.id, 'conv-late'));

    assert.equal(late?.agentSessionId, null);
    assert.partialDeepStrictEqual(late?.data, { sessionId: null, localIds: [], canvas: null });

    // Nothing is settled on the run that took its owner off.
    refused.clear();
    running.clear();
    assert.deepEqual(await run(true), { ...none, due: 3, erased: 1, absent: 2 });
    assert.deepEqual(await pending(), ['deleted', 'fresh', 'kept', 'running']);
    await dayPasses();
    await run(true);
    assert.deepEqual(await pending(), ['fresh', 'kept']);
    assert.deepEqual(await run(true), none);
});

test('a run cut short by a conversation that fails has sent every other', async (t) => {
    const database = await createTestDatabase();
    t.after(() => database.teardown());

    await applyMigrations(database.migratorPool(), {
        migrationsFolder: path.resolve(import.meta.dirname, '../migrations'),
        runtimeDbUser: database.runtimeUser,
        migratorDbUser: database.migratorUser,
    });

    const db = drizzle(database.runtimePool());
    const ids = Array.from({ length: 30 }, (_, index) => `deleted-${index + 10}`);
    const sent = new Set<string>();
    const deadline = new AbortController();

    await db.insert(studioSessionOwner).values(ids.map((id) => ({ agentSessionId: id })));
    await assert.rejects(
        eraseConversations(
            db,
            async (batch) => {
                batch.forEach((id) => sent.add(id));

                if (batch.length === 1) {
                    deadline.abort();
                }

                assert.ok(!batch.includes('deleted-10'), 'the harness failed');
                deadline.signal.throwIfAborted();

                return { erased: batch, absent: [], busy: [] };
            },
            { apply: true, signal: deadline.signal },
        ),
        { name: 'AbortError' },
    );
    assert.deepEqual([...sent].sort(), ids);
});

test('migration 0038 gives a save without an owner row its owner', async (t) => {
    const database = await createTestDatabase();
    t.after(() => database.teardown());

    const migrate = (migrationsFolder: string) =>
        applyMigrations(database.migratorPool(), {
            migrationsFolder,
            runtimeDbUser: database.runtimeUser,
            migratorDbUser: database.migratorUser,
        });
    const folder = path.resolve(import.meta.dirname, '../migrations');

    await migrate(migrationsWhere(({ tag }) => tag < '0038'));

    const db = drizzle(database.runtimePool());

    await db.insert(user).values({ id: 'user-ana', name: 'Ana', email: 'ana@example.org' });
    await db.insert(conversation).values({
        id: 'conv-ana',
        userId: 'user-ana',
        title: 'Aid question',
        agentSessionId: 'unowned',
        data: saved('conv-ana', 'unowned'),
    });
    await migrate(folder);

    const owners = await db
        .select({ id: studioSessionOwner.agentSessionId, userId: studioSessionOwner.userId })
        .from(studioSessionOwner);

    assert.deepEqual(owners, [{ id: 'unowned', userId: 'user-ana' }]);
});

const answering = (body: unknown, status = 200) =>
    eraseInHarness({
        base: 'http://harness.test',
        token: 'secret',
        signal: new AbortController().signal,
        fetch: async () => Response.json(body, { status }),
    });

for (const [name, body, status] of [
    ['a refusal', {}, 404],
    ['an id left out', { dry_run: false, erased: ['a'], absent: [], busy: [] }, 200],
    [
        'a dry run in place of an erase',
        { dry_run: true, erased: ['a', 'b'], absent: [], busy: [] },
        200,
    ],
] as const) {
    test(`an erase answered with ${name} fails the run`, async () => {
        await assert.rejects(answering(body, status)(['a', 'b'], false));
    });
}
