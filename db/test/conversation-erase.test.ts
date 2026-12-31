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
import {
    type EraseInHarness,
    eraseConversations,
    eraseInHarness,
    UNSAVED_HOURS,
} from '../conversation-erase.ts';
import { conversation, studioSessionOwner, user } from '../schema.ts';
import { createTestDatabase } from './harness.ts';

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
    // Stored by a release that wrote no owner row.
    await saveConversation(db, 'user-ben', saved('conv-unowned', 'unowned'));
    await db.delete(studioSessionOwner).where(eq(studioSessionOwner.agentSessionId, 'unowned'));

    await db.delete(user).where(eq(user.id, 'user-ana'));
    await deleteSavedConversation(db, 'user-ben', 'conv-deleted');
    await db.delete(conversation).where(eq(conversation.id, 'conv-past'));
    await deleteSavedConversation(db, 'user-ben', 'conv-unowned');

    await db
        .update(studioSessionOwner)
        .set({ createdAt: sql`now() - make_interval(hours => ${UNSAVED_HOURS + 1})` });
    // A turn just claimed it, and the page's first save is on its way.
    await claimSessionOwner(db, 'fresh', 'user-ben');

    const due = ['deleted', 'of-account', 'running', 'unowned'];
    const stored = new Set([...due, 'kept', 'fresh', 'guest']);
    const running = new Set(['running']);
    const erase = harnessOf(stored, running);

    assert.deepEqual(await eraseConversations(db, erase, { apply: false }), {
        due: 4,
        unsaved: 3,
        erased: 3,
        absent: 0,
        busy: 1,
    });
    assert.equal(stored.size, 7);
    assert.deepEqual(await sessionOwners(db, 'deleted'), ['user-ben']);

    assert.deepEqual(await eraseConversations(db, erase, { apply: true }), {
        due: 4,
        unsaved: 3,
        erased: 3,
        absent: 0,
        busy: 1,
    });
    assert.deepEqual([...stored].sort(), ['fresh', 'guest', 'kept', 'running']);
    // The proxy refuses a turn of a conversation nobody owns.
    assert.deepEqual(await sessionOwners(db, 'running'), [null]);
    assert.deepEqual(await sessionOwners(db, 'kept'), ['user-ben']);

    // The next run marks what the harness holds no more, and retries the rest.
    running.clear();
    assert.deepEqual(await eraseConversations(db, erase, { apply: true }), {
        due: 4,
        unsaved: 0,
        erased: 1,
        absent: 3,
        busy: 0,
    });
    assert.deepEqual(await pending(), ['fresh', 'kept', 'running']);
    await eraseConversations(db, erase, { apply: true });
    assert.deepEqual(await pending(), ['fresh', 'kept']);
    assert.equal((await eraseConversations(db, erase, { apply: true })).due, 0);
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
