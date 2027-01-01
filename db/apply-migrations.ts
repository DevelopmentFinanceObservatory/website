import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DrizzleQueryError } from 'drizzle-orm/errors';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import type { Pool, PoolClient } from 'pg';

// The character set dfo-apis' `dataset_store` migrator accepts. A Postgres role name can be an
// email-shaped service account (dots, @, hyphens), and the pattern stops a value breaking out of
// the quoted identifier it is substituted into.
const VALID_IDENTIFIER = /^[A-Za-z0-9@._-]+$/;
const PLACEHOLDER = /\{\{(\w+)\}\}/g;

// Must match `migrations.schema` in drizzle.config.ts, or this runner and a local `drizzle-kit
// migrate` disagree on which migrations are applied.
const MIGRATIONS_SCHEMA = 'public';

// drizzle-orm reads `__drizzle_migrations` before it opens a transaction, so two overlapping runs
// would both decide to apply. GitHub Actions concurrency groups do not cover a manual `gcloud run
// jobs execute`, hence a Postgres advisory lock. Advisory locks are scoped to the database, so
// environments that share one instance cannot collide.
// The key is a literal because `hashtext` is undocumented and may change between Postgres versions.
// It is the first 52 bits of sha256('dfo-website:db/apply-migrations.ts:advisory-lock'), below
// Number.MAX_SAFE_INTEGER.
const MIGRATION_LOCK_KEY = 4148185744282626;

// Bounded, so a run that loses the race fails in seconds and names the conflict. Blocking on
// `pg_advisory_lock` would spend the Cloud Run Job's 600 s timeout and fail the deploy.
const MIGRATION_LOCK_RETRY_ATTEMPTS = 10;
const MIGRATION_LOCK_RETRY_DELAY_MS = 500;

export class MigrationTemplateError extends Error {}

export class MigrationLockError extends Error {}

/** A statement Postgres refused, named by its place in the migration files. */
export class MigrationStatementError extends Error {}

function sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Throws `MigrationLockError` when the retries run out. The caller must let it fail the run. */
async function acquireMigrationLock(client: PoolClient): Promise<void> {
    for (let attempt = 1; attempt <= MIGRATION_LOCK_RETRY_ATTEMPTS; attempt++) {
        const result = await client.query<{ locked: boolean }>(
            'select pg_try_advisory_lock($1) as locked',
            [MIGRATION_LOCK_KEY],
        );

        if (result.rows[0]?.locked) {
            return;
        }

        if (attempt < MIGRATION_LOCK_RETRY_ATTEMPTS) {
            await sleep(MIGRATION_LOCK_RETRY_DELAY_MS);
        }
    }

    throw new MigrationLockError(
        `could not acquire migration advisory lock ${MIGRATION_LOCK_KEY} after ` +
            `${MIGRATION_LOCK_RETRY_ATTEMPTS} attempts (` +
            `${MIGRATION_LOCK_RETRY_ATTEMPTS * MIGRATION_LOCK_RETRY_DELAY_MS}ms); ` +
            'another applyMigrations run holds it',
    );
}

function renderTemplate(sqlText: string, substitutions: Record<string, string>): string {
    return sqlText.replace(PLACEHOLDER, (_match, key: string) => {
        if (!(key in substitutions)) {
            throw new MigrationTemplateError(
                `migration references undefined placeholder {{${key}}}`,
            );
        }

        const value = substitutions[key];

        if (!VALID_IDENTIFIER.test(value)) {
            throw new MigrationTemplateError(
                `substitution value for ${key} contains characters outside ` +
                    `[A-Za-z0-9@._-]: ${JSON.stringify(value)}`,
            );
        }

        return value;
    });
}

/**
 * Renders every file, though only migration 0000 has placeholders, so an unknown `{{KEY}}` in a
 * later migration is an error here.
 */
function renderMigrationsFolder(
    migrationsFolder: string,
    substitutions: Record<string, string>,
): string {
    const scratchDir = fs.mkdtempSync(path.join(os.tmpdir(), 'website-migrations-'));

    fs.cpSync(migrationsFolder, scratchDir, { recursive: true });

    for (const entry of fs.readdirSync(scratchDir)) {
        if (!entry.endsWith('.sql')) continue;

        const filePath = path.join(scratchDir, entry);
        const rendered = renderTemplate(fs.readFileSync(filePath, 'utf8'), substitutions);

        fs.writeFileSync(filePath, rendered);
    }

    return scratchDir;
}

const STATEMENT_BREAKPOINT = '--> statement-breakpoint';

function placeOf(query: string, folder: string): string {
    const places = fs
        .readdirSync(folder)
        .filter((entry) => entry.endsWith('.sql'))
        .sort()
        .flatMap((entry) => {
            const statements = fs
                .readFileSync(path.join(folder, entry), 'utf8')
                .split(STATEMENT_BREAKPOINT);

            return statements.flatMap((statement, index) =>
                statement.trim() === query.trim()
                    ? [`${entry}, statement ${index + 1} of ${statements.length}`]
                    : [],
            );
        });

    return places.length > 0
        ? `migration failed: ${places.join(', or ')}`
        : 'migration failed at a statement no migration file holds';
}

export interface ApplyMigrationsOptions {
    migrationsFolder: string;
    runtimeDbUser: string;
    migratorDbUser: string;
}

/**
 * Checks out one client for the lock and the migrations: the production pool has `max: 1`, so a
 * second checkout would queue for ever. A `MigrationStatementError` quotes nothing of the query.
 */
export async function applyMigrations(pool: Pool, options: ApplyMigrationsOptions): Promise<void> {
    const scratchDir = renderMigrationsFolder(options.migrationsFolder, {
        RUNTIME_DB_USER: options.runtimeDbUser,
        MIGRATOR_DB_USER: options.migratorDbUser,
    });

    const client = await pool.connect();
    let lockHeld = false;

    try {
        await acquireMigrationLock(client);
        lockHeld = true;

        const db = drizzle(client);

        await migrate(db, {
            migrationsFolder: scratchDir,
            migrationsSchema: MIGRATIONS_SCHEMA,
        });
    } catch (error) {
        if (error instanceof DrizzleQueryError) {
            const { cause } = error;

            throw new MigrationStatementError(
                [placeOf(error.query, scratchDir), cause?.message].filter(Boolean).join('\n'),
                { cause },
            );
        }

        throw error;
    } finally {
        // Nested so a failed unlock cannot skip `client.release()`, without which `pool.end()`
        // hangs.
        try {
            if (lockHeld) {
                await client.query('select pg_advisory_unlock($1)', [MIGRATION_LOCK_KEY]);
            }
        } finally {
            client.release();
            fs.rmSync(scratchDir, { recursive: true, force: true });
        }
    }
}
