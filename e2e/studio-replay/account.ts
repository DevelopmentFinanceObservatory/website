/**
 * The site reads its sessions from Postgres, so this makes a throwaway database on the server the
 * PG* variables name, with one user and one session. The site must run with the same `secret`.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import path from 'node:path';

import { makeSignature } from 'better-auth/crypto';

import { applyMigrations } from '../../db/apply-migrations.ts';
import { createTestDatabase } from '../../db/test/harness.ts';

export type Reader = {
    databaseUrl: string;
    secret: string;
    cookie: { name: string; value: string };
    close: () => Promise<void>;
};

const MIGRATIONS = path.resolve(import.meta.dirname, '..', '..', 'db', 'migrations');

export const postgresAt = () =>
    `${process.env.PGUSER ?? 'postgres'}@${process.env.PGHOST ?? 'localhost'}:${process.env.PGPORT ?? 5433}`;

export const makeReader = async (): Promise<Reader> => {
    const database = await createTestDatabase();

    try {
        await applyMigrations(database.migratorPool(), {
            migrationsFolder: MIGRATIONS,
            runtimeDbUser: database.runtimeUser,
            migratorDbUser: database.migratorUser,
        });

        // Made for this run alone and kept out of every log.
        const secret = randomBytes(32).toString('base64');
        const token = randomBytes(24).toString('base64url');
        const userId = randomUUID();
        const admin = database.adminPool();

        await admin.query(
            'insert into "user" (id, name, email, email_verified) values ($1, $2, $3, true)',
            [userId, 'Replay reader', `reader-${userId.slice(0, 8)}@example.test`],
        );
        await admin.query(
            `insert into session (id, token, user_id, expires_at, updated_at)
             values ($1, $2, $3, now() + interval '1 day', now())`,
            [randomUUID(), token, userId],
        );

        const host = process.env.PGHOST ?? 'localhost';
        const port = process.env.PGPORT ?? 5433;
        const runtime = `${encodeURIComponent(database.runtimeUser)}:${encodeURIComponent(database.runtimePassword)}`;

        return {
            databaseUrl: `postgresql://${runtime}@${host}:${port}/${database.databaseName}`,
            secret,
            // As Better Auth's setSignedCookie: token, dot, base64 HMAC-SHA256 under the secret,
            // URI-encoded.
            cookie: {
                name: 'better-auth.session_token',
                value: encodeURIComponent(`${token}.${await makeSignature(token, secret)}`),
            },
            close: () => database.teardown(),
        };
    } catch (error) {
        await database.teardown();
        throw error;
    }
};
