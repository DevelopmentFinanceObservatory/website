import type { Config } from 'drizzle-kit';

// For `drizzle-kit generate` only. `drizzle-kit migrate` does not work locally, since migration
// 0000 has placeholders that only `applyMigrations` renders: use `just db-migrate`.
//
// `migrations.schema` must match the `migrationsSchema` in db/apply-migrations.ts, or a stray
// `drizzle-kit migrate` and the runner disagree on which migrations are applied.
export default {
    schema: './db/schema.ts',
    out: './db/migrations',
    dialect: 'postgresql',
    migrations: {
        schema: 'public',
    },
} satisfies Config;
