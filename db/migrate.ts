import path from 'node:path';
import { applyMigrations } from './apply-migrations';
import { buildMigratorPool, readMigratorEnv } from './connection';
import { syncWebmailDomains } from './webmail-domains';

// From cwd, which does not depend on esbuild's layout: deploy/Dockerfile fixes both paths.
const MIGRATIONS_FOLDER = path.resolve(process.cwd(), 'db/migrations');

async function main(): Promise<void> {
    const env = readMigratorEnv();
    const { pool, connector } = await buildMigratorPool(env);

    try {
        await applyMigrations(pool, {
            migrationsFolder: MIGRATIONS_FOLDER,
            runtimeDbUser: env.runtimeDbUser,
            migratorDbUser: env.migratorDbUser,
        });
        await syncWebmailDomains(pool);

        console.log('migrations applied');
    } finally {
        // The pool closes first, so in-flight queries finish over the connector's tunnel.
        await pool.end();
        connector.close();
    }
}

main().catch((error: unknown) => {
    console.error('ERROR:', error instanceof Error ? error.stack : error);
    process.exitCode = 1;
});
