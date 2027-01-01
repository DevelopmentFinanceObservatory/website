import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { applyMigrations } from '../apply-migrations.ts';
import { CollectionRefused } from '../identity-references.ts';
import { eraseOldShares, writeOldShares } from '../old-shares.ts';
import { createTestDatabase } from './harness.ts';

test('only the old shares that were checked are erased, all or none', async (t) => {
    const database = await createTestDatabase();
    const directory = await mkdtemp(path.join(tmpdir(), 'old-shares-'));
    t.after(async () => {
        await rm(directory, { recursive: true, force: true });
        await database.teardown();
    });
    await applyMigrations(database.migratorPool(), {
        migrationsFolder: path.resolve(import.meta.dirname, '../migrations'),
        runtimeDbUser: database.runtimeUser,
        migratorDbUser: database.migratorUser,
    });

    const pool = database.runtimePool();
    const add = (id: string, createdAt: string) =>
        pool.query(
            `insert into share (id, kind, title, data, created_at) values ($1, 'search', 't', '{}', $2)`,
            [id, createdAt],
        );
    const left = async () => {
        const { rows } = await pool.query(
            'select (select count(*) from share)::int as shares, (select count(*) from share_ref)::int as parts',
        );

        return rows[0];
    };
    const list = async (name: string) => {
        const file = path.join(directory, name);
        const shares = await writeOldShares(pool, { target: { file } });
        const text = await readFile(file, 'utf8');

        return { shares, text, checked: createHash('sha256').update(text).digest('hex') };
    };

    await add('srchOneB', '2026-09-02T12:00:00+02:00');
    await add('srchOneA', '2026-09-01T10:00:00.000001Z');
    await pool.query(
        `insert into share_ref (share_id, part_index, spec_id, identity) values ('srchOneA', 0, 'spec_1', '{}')`,
    );

    const first = await list('first.json');

    assert.equal(first.shares, 2);
    assert.deepEqual(JSON.parse(first.text), {
        srchOneA: '2026-09-01T10:00:00.000001Z',
        srchOneB: '2026-09-02T10:00:00.000000Z',
    });

    await add('srchOneC', '2026-09-03T10:00:00Z');
    await assert.rejects(eraseOldShares(pool, first.checked), CollectionRefused);
    assert.deepEqual(await left(), { shares: 3, parts: 1 });

    const second = await list('second.json');

    assert.equal(await eraseOldShares(pool, second.checked), 3);
    assert.deepEqual(await left(), { shares: 0, parts: 0 });
});
