import path from 'node:path';
import { Pool } from './client.ts';
import { applyMigrations } from './apply-migrations.ts';
import { ensureDatabaseRoles, type AdminConnection } from './local-roles.ts';
import { syncWebmailDomains } from './webmail-domains.ts';

const MIGRATIONS_FOLDER = path.resolve(import.meta.dirname, 'migrations');

const SUPERUSER_HOST = process.env.PGHOST ?? 'localhost';
const SUPERUSER_PORT = Number(process.env.PGPORT ?? 5433);
const SUPERUSER_USER = process.env.PGUSER ?? 'postgres';
const SUPERUSER_PASSWORD = process.env.PGPASSWORD ?? 'postgres';

// Stable names. Keep them in step with the DATABASE_URL example in .env.example.
const DATABASE_NAME = 'website';
const MIGRATOR_USER = 'website_migrator';
const MIGRATOR_PASSWORD = 'website_migrator_dev_password';
const RUNTIME_USER = 'website_runtime';
const RUNTIME_PASSWORD = 'website_runtime_dev_password';

async function main(): Promise<void> {
    const adminConnection: AdminConnection = {
        host: SUPERUSER_HOST,
        port: SUPERUSER_PORT,
        user: SUPERUSER_USER,
        password: SUPERUSER_PASSWORD,
    };

    await ensureDatabaseRoles(adminConnection, {
        databaseName: DATABASE_NAME,
        migratorUser: MIGRATOR_USER,
        migratorPassword: MIGRATOR_PASSWORD,
        runtimeUser: RUNTIME_USER,
        runtimePassword: RUNTIME_PASSWORD,
    });

    const migratorPool = new Pool({
        host: SUPERUSER_HOST,
        port: SUPERUSER_PORT,
        user: MIGRATOR_USER,
        password: MIGRATOR_PASSWORD,
        database: DATABASE_NAME,
        max: 1,
    });

    try {
        await applyMigrations(migratorPool, {
            migrationsFolder: MIGRATIONS_FOLDER,
            runtimeDbUser: RUNTIME_USER,
            migratorDbUser: MIGRATOR_USER,
        });
        await syncWebmailDomains(migratorPool);

        console.log('local migrations applied');
    } finally {
        await migratorPool.end();
    }
}

main().catch((error: unknown) => {
    console.error('ERROR:', error instanceof Error ? error.stack : error);
    process.exitCode = 1;
});
