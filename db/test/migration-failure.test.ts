/**
 * A failed migration names its file and the statement's place in it, and
 * prints nothing of the query (db/apply-migrations.ts).
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { inspect } from 'node:util';

import { applyMigrations } from '../apply-migrations.ts';
import { createTestDatabase } from './harness.ts';

const BREAK = '\n--> statement-breakpoint\n';
const REFUSED = `insert into probe (mail) values ('ana@example.org')`;

// A migrations folder whose journal lists `files`, a map of tag to statements.
const folderOf = (files: Record<string, string[]>): string => {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'migration-failure-'));

    fs.mkdirSync(path.join(folder, 'meta'));
    fs.writeFileSync(
        path.join(folder, 'meta/_journal.json'),
        JSON.stringify({
            entries: Object.keys(files).map((tag, idx) => ({
                idx,
                version: '7',
                when: idx + 1,
                tag,
                breakpoints: true,
            })),
        }),
    );

    for (const [tag, statements] of Object.entries(files)) {
        fs.writeFileSync(path.join(folder, `${tag}.sql`), statements.join(BREAK));
    }

    return folder;
};

test('a failed migration is named by file and statement, without its query', async (t) => {
    const database = await createTestDatabase();
    t.after(() => database.teardown());

    const create = 'create table probe (mail text check (length(mail) < 5))';
    // Fails drizzle-orm's own insert into its bookkeeping table.
    const closeBook = 'alter table public.__drizzle_migrations add check (id < 0)';
    const cases: { files: Record<string, string[]>; place: RegExp }[] = [
        {
            files: { '0000_a': [create, REFUSED, 'select 1'] },
            place: /: migration failed: 0000_a\.sql, statement 2 of 3$/m,
        },
        {
            files: { '0000_a': [create], '0001_b': [REFUSED], '0002_c': ['select 1', REFUSED] },
            place: /0001_b\.sql, statement 1 of 1, or 0002_c\.sql, statement 2 of 2$/m,
        },
        {
            files: { '0000_a': [closeBook] },
            place: /: migration failed at a statement no migration file holds$/m,
        },
    ];

    for (const { files, place } of cases) {
        const migrationsFolder = folderOf(files);
        t.after(() => fs.rmSync(migrationsFolder, { recursive: true }));

        const error = await applyMigrations(database.migratorPool(), {
            migrationsFolder,
            runtimeDbUser: database.runtimeUser,
            migratorDbUser: database.migratorUser,
        }).then(
            () => assert.fail('the migration applied'),
            (reason: unknown) => reason,
        );
        // The migrate job prints the stack, which shows no cause.
        const stack = (error as Error).stack ?? '';

        assert.match(stack, place);
        assert.match(stack, /Postgres error 23514/);
        assert.doesNotMatch(inspect(error), /ana@example|insert into|alter table/);
    }
});
