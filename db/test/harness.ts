import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Client, Pool } from '../client.ts';
import { ensureDatabaseRoles, type AdminConnection } from '../local-roles.ts';

/** The defaults match `just db-up`'s container on port 5433. ci.yml sets them explicitly. */
const SUPERUSER_HOST = process.env.PGHOST ?? 'localhost';
const SUPERUSER_PORT = Number(process.env.PGPORT ?? 5433);
const SUPERUSER_USER = process.env.PGUSER ?? 'postgres';
const SUPERUSER_PASSWORD = process.env.PGPASSWORD ?? 'postgres';

const ADMIN_CONNECTION: AdminConnection = {
    host: SUPERUSER_HOST,
    port: SUPERUSER_PORT,
    user: SUPERUSER_USER,
    password: SUPERUSER_PASSWORD,
};

export interface TestDatabase {
    databaseName: string;
    migratorUser: string;
    migratorPassword: string;
    runtimeUser: string;
    runtimePassword: string;
    /** `max: 1` as in `connection.ts`. */
    migratorPool(): Pool;
    runtimePool(): Pool;
    /** For setup and assertions only. */
    adminPool(): Pool;
    teardown(): Promise<void>;
}

function poolFor(database: string, user: string, password: string): Pool {
    return new Pool({
        host: SUPERUSER_HOST,
        port: SUPERUSER_PORT,
        user,
        password,
        database,
        max: 1,
    });
}

/**
 * The migrator role has only the privileges of production's IAM database user (CONNECT and CREATE
 * on the database, CREATE and USAGE on schema `public`), and the runtime role none beyond PUBLIC's
 * defaults. A superuser or database owner would make migration 0000's grant and revoke assertions
 * pass vacuously.
 */
export async function createTestDatabase(): Promise<TestDatabase> {
    const suffix = randomBytes(4).toString('hex');
    const databaseName = `test_migrate_${suffix}`;
    const migratorUser = `test_migrator_${suffix}`;
    const runtimeUser = `test_runtime_${suffix}`;
    const migratorPassword = randomBytes(16).toString('hex');
    const runtimePassword = randomBytes(16).toString('hex');

    await ensureDatabaseRoles(ADMIN_CONNECTION, {
        databaseName,
        migratorUser,
        migratorPassword,
        runtimeUser,
        runtimePassword,
    });

    const pools: Pool[] = [];
    const closed: Promise<void>[] = [];

    const open = (user: string, password: string): Pool => {
        const pool = poolFor(databaseName, user, password);
        pool.on('connect', (client) => {
            closed.push(new Promise((resolve) => client.once('end', resolve)));
        });
        pools.push(pool);
        return pool;
    };

    return {
        databaseName,
        migratorUser,
        migratorPassword,
        runtimeUser,
        runtimePassword,
        migratorPool(): Pool {
            return open(migratorUser, migratorPassword);
        },
        runtimePool(): Pool {
            return open(runtimeUser, runtimePassword);
        },
        adminPool(): Pool {
            return open(SUPERUSER_USER, SUPERUSER_PASSWORD);
        },
        async teardown(): Promise<void> {
            // `pool.end()` resolves before its clients have closed. A backend that has not read its
            // client's Terminate when the terminate below reaches it sends a FATAL error, which the
            // ended pool emits with no listener.
            await Promise.all(pools.map((pool) => pool.end()));
            await Promise.all(closed);

            const admin = new Client({
                host: SUPERUSER_HOST,
                port: SUPERUSER_PORT,
                user: SUPERUSER_USER,
                password: SUPERUSER_PASSWORD,
                database: 'postgres',
            });
            await admin.connect();

            try {
                // A leaked pool's connections would make the drop fail.
                await admin.query(
                    `select pg_terminate_backend(pid) from pg_stat_activity
                     where datname = $1 and pid <> pg_backend_pid()`,
                    [databaseName],
                );
                await admin.query(`drop database if exists "${databaseName}"`);
                await admin.query(`drop role if exists "${migratorUser}"`);
                await admin.query(`drop role if exists "${runtimeUser}"`);
            } finally {
                await admin.end();
            }
        },
    };
}

const MIGRATIONS_FOLDER = path.resolve(import.meta.dirname, '../migrations');

interface JournalEntry {
    idx: number;
    tag: string;
}

export function migrationsWhere(keep: (entry: JournalEntry) => boolean): string {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'website-migrations-where-'));
    const journalPath = path.join(folder, 'meta', '_journal.json');

    fs.cpSync(MIGRATIONS_FOLDER, folder, { recursive: true });

    const journal = JSON.parse(fs.readFileSync(journalPath, 'utf8'));

    journal.entries = journal.entries.filter(keep);
    fs.writeFileSync(journalPath, JSON.stringify(journal));

    return folder;
}

export const migrationsThrough = (last: number): string =>
    migrationsWhere((entry) => entry.idx <= last);
