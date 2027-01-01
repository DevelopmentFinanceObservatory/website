import { readFileSync } from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import test from 'node:test';
import { applyMigrations, MigrationLockError } from '../apply-migrations.ts';
import { createTestDatabase } from './harness.ts';

const MIGRATIONS_FOLDER = path.resolve(import.meta.dirname, '../migrations');

const MIGRATION_COUNT = (
    JSON.parse(readFileSync(path.join(MIGRATIONS_FOLDER, 'meta/_journal.json'), 'utf8')) as {
        entries: unknown[];
    }
).entries.length;

// Longer than the lock's retry budget (10 attempts of 500 ms), so a return to the blocking
// `pg_advisory_lock` fails this test instead of hanging the CI job.
const TEST_TIMEOUT_MS = 20_000;

/**
 * Each side gets a pool with `max: 1`, as `connection.ts` does, which shows that `applyMigrations`
 * does not deadlock on a single client.
 */
test(
    'two concurrent applyMigrations runs apply exactly once and neither hangs',
    { timeout: TEST_TIMEOUT_MS },
    async (t) => {
        const database = await createTestDatabase();
        t.after(() => database.teardown());

        const poolA = database.migratorPool();
        const poolB = database.migratorPool();
        const options = {
            migrationsFolder: MIGRATIONS_FOLDER,
            runtimeDbUser: database.runtimeUser,
            migratorDbUser: database.migratorUser,
        };

        const results = await Promise.allSettled([
            applyMigrations(poolA, options),
            applyMigrations(poolB, options),
        ]);

        for (const result of results) {
            if (result.status === 'rejected') {
                assert.ok(
                    result.reason instanceof MigrationLockError,
                    `expected a losing run to fail with MigrationLockError naming the ` +
                        `conflict, got: ${String(result.reason)}`,
                );
            }
        }

        assert.ok(
            results.some((result) => result.status === 'fulfilled'),
            'expected at least one of the two concurrent runs to apply the migration',
        );

        const admin = database.adminPool();
        const { rows } = await admin.query<{ count: string }>(
            'select count(*)::text as count from __drizzle_migrations',
        );
        assert.equal(
            rows[0]?.count,
            String(MIGRATION_COUNT),
            'each migration must be applied exactly once',
        );
    },
);
