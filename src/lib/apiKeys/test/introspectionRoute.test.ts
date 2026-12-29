/**
 * POST /api/internal/api-keys/introspect as dfo-apis calls it: the real route
 * on a migrated database, with only Google's key set stubbed. The rules it
 * applies are covered in introspection.test.ts.
 */
import '../../test/serverModules.ts';

import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';

import { defaultKeyHasher } from '@better-auth/api-key';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';

import { applyMigrations } from '../../../../db/apply-migrations.ts';
import { createTestDatabase } from '../../../../db/test/harness.ts';

const AUDIENCE = 'https://site.example';
const ACCOUNT = 'apis@project.iam.gserviceaccount.com';

test('dfo-apis is answered on X-DFO-Service-Token alone, with the limits the site applies', async (t) => {
    const database = await createTestDatabase();
    let closePools = async (): Promise<void> => {};

    t.after(async () => {
        await closePools();
        await database.teardown();
    });

    await applyMigrations(database.migratorPool(), {
        migrationsFolder: path.resolve(import.meta.dirname, '../../../../db/migrations'),
        runtimeDbUser: database.runtimeUser,
        migratorDbUser: database.migratorUser,
    });

    const { host, port } = database.runtimePool().options;

    // The route's modules read these when they load.
    for (const name of Object.keys(process.env)) {
        if (name.startsWith('WEBSITE_')) delete process.env[name];
    }

    delete process.env.API_KEYS_ENABLED;
    Object.assign(process.env, {
        DATABASE_URL: `postgres://${database.runtimeUser}:${database.runtimePassword}@${host}:${port}/${database.databaseName}`,
        RATE_LIMIT_KEYED: '700',
        API_KEY_DAILY_LIMIT: '12000',
        API_KEY_INTROSPECTION_ACCOUNTS: ACCOUNT,
        API_KEY_INTROSPECTION_AUDIENCE: AUDIENCE,
    });

    const { POST } = await import('../../../app/api/internal/api-keys/introspect/route.ts');
    ({ closePools } = await import('../../db/index.ts'));

    const { publicKey, privateKey } = await generateKeyPair('RS256');
    const keySet = { keys: [{ ...(await exportJWK(publicKey)), kid: 'k', alg: 'RS256' }] };

    t.mock.method(globalThis, 'fetch', async () => Response.json(keySet));

    const token = await new SignJWT({ email: ACCOUNT, email_verified: true })
        .setProtectedHeader({ alg: 'RS256', kid: 'k' })
        .setIssuer('https://accounts.google.com')
        .setAudience(AUDIENCE)
        .setIssuedAt()
        .setExpirationTime('10m')
        .sign(privateKey);
    // Cloud Run passes on the token it checked with this in place of a signature.
    const stripped = `${token.slice(0, token.lastIndexOf('.'))}.SIGNATURE_REMOVED_BY_GOOGLE`;
    const hash = await defaultKeyHasher('dfo_k_a-key');
    const ask = async (headers: Record<string, string>) => {
        const response = await POST(
            new Request(`${AUDIENCE}/api/internal/api-keys/introspect`, {
                method: 'POST',
                headers,
                body: JSON.stringify({ hash }),
            }),
        );

        return { status: response.status, body: await response.json() };
    };
    const sent = {
        'x-serverless-authorization': `Bearer ${stripped}`,
        'x-dfo-service-token': token,
    };
    const admin = database.adminPool();

    await admin.query(
        `insert into "user" (id, name, email, email_verified, created_at, updated_at)
         values ('ann', 'ann', 'ann@one.test', true, now(), now())`,
    );
    await admin.query(
        `insert into apikey (id, key, reference_id, enabled, created_at, updated_at)
         values ('id-ann', $1, 'ann', true, now(), now())`,
        [hash],
    );

    const known = { known: true, key_id: 'id-ann', account: 'ann' };

    assert.deepEqual(await ask(sent), {
        status: 200,
        body: { ...known, rate_limit: 700, daily_limit: 12_000 },
    });

    await admin.query(`update "user" set api_rate_limit = 50, api_daily_limit = 900`);
    assert.deepEqual((await ask(sent)).body, { ...known, rate_limit: 50, daily_limit: 900 });

    const refused: Record<string, string>[] = [
        { authorization: `Bearer ${token}` },
        { 'x-serverless-authorization': `Bearer ${token}` },
        { 'x-dfo-service-token': stripped },
    ];

    for (const headers of refused) {
        assert.equal((await ask(headers)).status, 401, Object.keys(headers)[0]);
    }

    process.env.API_KEYS_ENABLED = 'false';
    assert.deepEqual(await ask(sent), { status: 200, body: { known: false } });
});
