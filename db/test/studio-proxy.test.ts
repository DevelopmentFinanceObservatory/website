import path from 'node:path';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import test from 'node:test';
import { drizzle } from 'drizzle-orm/node-postgres';
import type { Pool } from 'pg';
import { applyMigrations } from '../apply-migrations.ts';
import { user } from '../schema.ts';
import { createTestDatabase } from './harness.ts';

const MIGRATIONS_FOLDER = path.resolve(import.meta.dirname, '../migrations');

/**
 * The rate limit is counted before the body is read and the owner checked, so a rate-limited turn
 * claims no conversation and a body the proxy refuses counts too.
 */
test('a Studio call counts once and a rate-limited turn writes no owner row', async (t) => {
    const database = await createTestDatabase();

    // src/lib/db caches its pools on globalThis, and they must end before the database goes.
    t.after(async () => {
        const pools = globalThis as unknown as { pool?: Pool; counterPool?: Pool };

        await Promise.all([pools.pool?.end(), pools.counterPool?.end()]);
        await database.teardown();
    });

    await applyMigrations(database.migratorPool(), {
        migrationsFolder: MIGRATIONS_FOLDER,
        runtimeDbUser: database.runtimeUser,
        migratorDbUser: database.migratorUser,
    });

    const db = drizzle(database.runtimePool());

    await db.insert(user).values([
        { id: 'user-ana', name: 'Ana', email: 'ana@example.org' },
        { id: 'user-ben', name: 'Ben', email: 'ben@example.org' },
    ]);

    const harness = createServer((_req, res) => {
        res.writeHead(200, { 'content-type': 'application/json' }).end('{}');
    });

    harness.listen(0, '127.0.0.1');
    await once(harness, 'listening');
    t.after(() => {
        harness.closeAllConnections();
        harness.close();
    });

    const { port } = harness.address() as AddressInfo;
    const host = process.env.PGHOST ?? 'localhost';
    const pgPort = process.env.PGPORT ?? '5433';

    // Read when the proxy's modules load. The window is a day long, so both turns fall in the same
    // one.
    process.env.DATABASE_URL = `postgres://${database.runtimeUser}:${database.runtimePassword}@${host}:${pgPort}/${database.databaseName}`;
    process.env.RATE_LIMIT_API = '1';
    process.env.RATE_LIMIT_WINDOW_S = '86400';
    process.env.STUDIO_API_BASE = `http://127.0.0.1:${port}`;

    await import('../../src/lib/test/serverModules.ts');

    const { NextRequest } = await import('next/server.js');
    const { claimConversationOwner, conversationOwners } =
        await import('../../src/lib/chat/conversationStore.ts');
    const { studioProxy } = await import('../../src/lib/studio/studioProxy.ts');

    let signedIn = { id: 'user-ana', email: 'ana@example.org' };
    const proxy = studioProxy({
        getUser: async () => signedIn,
        ownersOf: conversationOwners,
        claimOwner: claimConversationOwner,
    });
    const { MAX_TURN_BODY_BYTES } = await import('../../src/lib/studio/studioAccess.ts');
    const post = (body: string) =>
        proxy(
            new NextRequest('http://site.test/api/v1/studio/turn', {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body,
            }),
            { params: Promise.resolve({ path: ['turn'] }) },
        );
    const turn = (conversationId: string) =>
        post(JSON.stringify({ conversation_id: conversationId, message: 'hi' }));

    const admin = database.adminPool();
    const counted = async () => {
        const { rows } = await admin.query<{ count: number }>(
            `select count from limit_counter where key like 'api:%'`,
        );

        return rows.map((row) => row.count);
    };

    assert.equal((await turn('conv-ana')).status, 200);
    assert.deepEqual(await conversationOwners('conv-ana'), ['user-ana']);
    assert.deepEqual(await counted(), [1]);

    signedIn = { id: 'user-ben', email: 'ben@example.org' };

    assert.equal((await turn('conv-ben')).status, 429);
    assert.deepEqual(await conversationOwners('conv-ben'), []);

    // One whose owner was taken off is refused in the harness's words, on
    // which the page goes on as a fork (isSessionGone).
    await admin.query('delete from limit_counter');
    await admin.query(`update studio_session_owner set user_id = null`);

    const gone = await turn('conv-ana');

    assert.equal(gone.status, 404);
    assert.partialDeepStrictEqual(await gone.json(), {
        error: 'not_found',
        pointer: '/conversation_id',
    });

    for (const [body, status] of [
        ['{', 400],
        ['x'.repeat(MAX_TURN_BODY_BYTES + 1), 413],
    ] as const) {
        await admin.query('delete from limit_counter');

        const refused = await post(body);

        assert.equal(refused.status, status);
        assert.equal(refused.headers.get('x-ratelimit-limit'), '1');
        assert.deepEqual(await counted(), [1]);
    }

    // A body that fails to read for any reason but a dropped client is the
    // server's fault: a retryable 503 that still carries the rate headers.
    await admin.query('delete from limit_counter');

    const failing = await proxy(
        new NextRequest('http://site.test/api/v1/studio/turn', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: new ReadableStream({
                pull: (controller) => controller.error(new Error('read failed')),
            }),
            duplex: 'half',
        } as ConstructorParameters<typeof NextRequest>[1]),
        { params: Promise.resolve({ path: ['turn'] }) },
    );
    const failure = await failing.json();

    assert.equal(failing.status, 503);
    assert.equal(failure.code, 'transient_unavailable');
    assert.equal(failure.retryable, true);
    assert.equal(failing.headers.get('x-ratelimit-limit'), '1');
});
