/**
 * Guest moves through the site's own Better Auth settings (../auth.ts), its
 * hook included, as the runtime role on a migrated database, against a stubbed
 * dfo-apis: whose account each guest's pages reach when a move fails and
 * several people share a browser, and what an account deletion does with a
 * move that is pending.
 */
import '../../test/serverModules.ts';

import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import path from 'node:path';
import test, { type TestContext } from 'node:test';

import { betterAuth } from 'better-auth';

import { applyMigrations } from '../../../../db/apply-migrations.ts';
import { createTestDatabase } from '../../../../db/test/harness.ts';

const BASE = 'http://localhost:3000';
const APIS = 'http://apis.test';

const database = await createTestDatabase();

await applyMigrations(database.migratorPool(), {
    migrationsFolder: path.resolve(import.meta.dirname, '../../../../db/migrations'),
    runtimeDbUser: database.runtimeUser,
    migratorDbUser: database.migratorUser,
});

const { host, port } = database.runtimePool().options;
const admin = database.adminPool();

// The modules below read these when they load.
for (const name of Object.keys(process.env)) {
    if (/^(WEBSITE_|V2_|CLOUD_RUN_JOB$)/.test(name)) delete process.env[name];
}

Object.assign(process.env, {
    DATABASE_URL: `postgres://${database.runtimeUser}:${database.runtimePassword}@${host}:${port}/${database.databaseName}`,
    CALLER_HMAC_KEY: 'test-hmac-key',
    SEARCH_API_BASE: APIS,
    // The account operations take the workload's own identity, which only a
    // Cloud Run service has.
    K_SERVICE: 'site',
    V2_COMPONENT_ACCOUNTS_ENABLED: 'true',
    BETTER_AUTH_URL: BASE,
    BETTER_AUTH_SECRET: 'a-test-secret-long-enough-for-better-auth',
    GITHUB_CLIENT_ID: 'test-client',
    GITHUB_CLIENT_SECRET: 'test-client-secret',
    AUTH_EMAIL_FROM: 'studio@site.test',
    SMTP_HOST: 'smtp.test',
    TURNSTILE_SITE_KEY: 'test-site-key',
    TURNSTILE_SECRET_KEY: 'test-turnstile-secret',
});

// What ../auth.ts sends and counts outside its own database.
const outside = { mail: [] as { subject: string }[], events: [] as unknown[][] };

Object.assign(globalThis, { outside });

const STANDINS: Record<string, string> = {
    '@/lib/mail/send': 'export const sendMail = async (mail) => { outside.mail.push(mail); };',
    '@/lib/auth/codeLimit': 'export const takeCodeAllowance = async () => ({ ok: true });',
    '@/lib/events/track':
        'export const track = async (...event) => { outside.events.push(event); }; export const userWho = () => ({});',
};

registerHooks({
    resolve(specifier, context, nextResolve) {
        const standin = STANDINS[specifier];

        return standin
            ? {
                  url: `data:text/javascript,${encodeURIComponent(standin)}`,
                  shortCircuit: true,
              }
            : nextResolve(specifier, context);
    },
});

const { auth: site } = await import('../auth.ts');
const { closePools } = await import('../../db/index.ts');
const { GUEST_COOKIE, guestSubject, issueGuestCookie } = await import('../../tokens/guest.ts');

const idToken = `h.${btoa(JSON.stringify({ exp: 4_000_000_000 }))}.s`;

test.after(async () => {
    await closePools();
    await database.teardown();
});

/** The guests with a move pending, in order. */
const pendingMoves = async (): Promise<string[]> =>
    (await admin.query<{ guest: string }>('select guest from guest_move order by guest')).rows.map(
        ({ guest }) => guest,
    );

type SignInPath = 'email' | 'github';

const setup = async (t: TestContext) => {
    t.mock.method(console, 'warn', () => {});
    t.mock.method(console, 'error', () => {});
    outside.events.length = 0;
    await admin.query('truncate "user", verification cascade');

    const auth = betterAuth({ ...site.options, rateLimit: { enabled: false } });

    // The API's answer to a move, the calls it was sent, the account it gave
    // each guest's pages to, and the accounts it deleted, with their pages.
    const api = {
        status: 200,
        code: 'forbidden',
        asked: [] as string[],
        owners: new Map<string, string>(),
        deleted: [] as string[],
    };
    // Who GitHub says is signing in.
    let email = '';

    t.mock.method(globalThis, 'fetch', async (input: string | URL, init?: RequestInit) => {
        const url = new URL(input);

        switch (url.host) {
            case 'challenges.cloudflare.com':
                return Response.json({ success: true });
            case 'github.com':
                return Response.json({ access_token: 'test-access', token_type: 'bearer' });
            case 'api.github.com':
                return Response.json(
                    url.pathname === '/user/emails'
                        ? [{ email, primary: true, verified: true }]
                        : { id: email, login: email, name: email, email },
                );
            case 'apis.test':
                break;
            default:
                return new Response(idToken);
        }

        const { user, guest } = JSON.parse(String(init?.body));

        if (url.pathname === '/internal/components/delete-account') {
            api.asked.push('delete-account');
            api.deleted.push(user);

            for (const [subject, owner] of api.owners) {
                if (owner === user) api.owners.delete(subject);
            }

            return Response.json({ withdrawn: 1, cancelled: 0 });
        }

        assert.equal(url.pathname, '/internal/components/move-guest');
        api.asked.push(guest);
        if (api.status === 200 && !api.owners.has(guest)) api.owners.set(guest, user);

        return Response.json({ code: api.code }, { status: api.status });
    });

    /** One browser, with cookies of its own. */
    const browser = () => {
        const jar = new Map<string, string>();
        const call = async (path: string, body?: object, status = 200) => {
            const response = await auth.handler(
                new Request(`${BASE}/api/auth${path}`, {
                    method: body ? 'POST' : 'GET',
                    headers: {
                        origin: BASE,
                        'content-type': 'application/json',
                        'x-captcha-response': 'test-captcha',
                        'x-dfo-client-ip': '203.0.113.7',
                        cookie: [...jar].map(([name, value]) => `${name}=${value}`).join('; '),
                    },
                    body: body && JSON.stringify(body),
                }),
            );

            assert.equal(response.status, status, path);

            for (const line of response.headers.getSetCookie()) {
                const [, name, value] = /^([^=]+)=([^;]*)/.exec(line)!;

                if (/max-age=0/i.test(line)) jar.delete(name!);
                else jar.set(name!, value!);
            }

            const text = await response.text();

            return text && status !== 302 ? JSON.parse(text) : null;
        };

        return {
            jar,
            /** Signs a person up, or in when they have an account, and answers their id. */
            signIn: async (name: string, path: SignInPath = 'email'): Promise<string> => {
                email = `${name}@one.test`;

                if (path === 'email') {
                    await call('/email-otp/send-verification-otp', { email, type: 'sign-in' });
                    const otp = outside.mail.at(-1)!.subject.slice(0, 6);

                    await call('/sign-in/email-otp', { email, otp });
                } else {
                    const { url } = await call('/sign-in/social', { provider: path });
                    const state = new URL(url).searchParams.get('state')!;

                    await call(
                        `/callback/${path}?${new URLSearchParams({ code: 'c', state })}`,
                        undefined,
                        302,
                    );
                }

                const { rows } = await admin.query('select id from "user" where email = $1', [
                    email,
                ]);

                return rows[0].id;
            },
            signOut: () => call('/sign-out', {}),
            readSession: () => call('/get-session'),
            deleteAccount: (status = 200) => call('/delete-user', {}, status),
            /** Registers a guest on the browser and answers its subject. */
            guest: (): string => {
                const cookie = issueGuestCookie('test-hmac-key');

                jar.set(GUEST_COOKIE, cookie);

                return guestSubject(new Headers({ cookie: `${GUEST_COOKIE}=${cookie}` }))!;
            },
        };
    };

    return { api, browser, ...browser() };
};

const accounts = async (): Promise<number> =>
    (await admin.query('select 1 from "user" where deleting_at is null')).rowCount!;

for (const path of ['email', 'github'] as const) {
    test(`a sign-in through ${path} moves the guest and clears its cookie`, async (t) => {
        const { api, jar, guest, signIn } = await setup(t);
        const subject = guest();
        const user = await signIn('u', path);

        assert.deepEqual([...api.owners], [[subject, user]]);
        assert.deepEqual([...jar.keys()], ['better-auth.session_token']);
        assert.deepEqual(
            outside.events.map(([name, props]) => [name, props]),
            [['auth.signin', { provider: path }]],
        );
    });
}

test('a later guest never reaches the next person after an earlier move failed', async (t) => {
    const { api, jar, guest, signIn, signOut } = await setup(t);
    const first = guest();

    api.status = 503;
    const user = await signIn('u');
    assert.equal(jar.has(GUEST_COOKIE), false);
    await signOut();

    const second = guest();

    // The API is still down for the second guest too.
    await signIn('u');
    assert.equal(jar.has(GUEST_COOKIE), false);
    await signOut();

    api.status = 200;
    await signIn('v');
    assert.deepEqual([...api.owners], []);
    await signOut();

    await signIn('u');
    assert.deepEqual(
        new Map([...api.owners].sort()),
        new Map(
            [
                [first, user],
                [second, user],
            ].sort() as [string, string][],
        ),
    );
    assert.deepEqual(await pendingMoves(), []);
});

test("another person's sign-in keeps a pending move and moves only their own guest", async (t) => {
    const { api, guest, signIn, signOut, readSession } = await setup(t);
    const first = guest();

    api.status = 503;
    const user = await signIn('u');
    await signOut();

    const other = guest();

    api.status = 200;
    const visitor = await signIn('v');
    await readSession();
    assert.deepEqual([...api.owners], [[other, visitor]]);
    assert.equal((await pendingMoves()).length, 1);
    await signOut();

    await signIn('u');
    assert.equal(api.owners.get(first), user);
    assert.deepEqual(await pendingMoves(), []);
});

test('a pending move outlasts every refusal, with one attempt a session read', async (t) => {
    const { api, guest, signIn, readSession } = await setup(t);
    const subject = guest();

    api.status = 403;
    const user = await signIn('u');

    for (const status of [400, 403, 404, 410, 503]) {
        api.status = status;
        api.asked.length = 0;
        await readSession();
        assert.deepEqual(api.asked, [subject], String(status));
        assert.equal((await pendingMoves()).length, 1, String(status));
    }

    api.status = 200;
    await readSession();
    assert.deepEqual([...api.owners], [[subject, user]]);
    assert.deepEqual(await pendingMoves(), []);

    // A move whose row outlived the API's answer is asked for again.
    await admin.query('insert into guest_move (guest, user_id) values ($1, $2)', [subject, user]);
    await readSession();
    assert.deepEqual([...api.owners], [[subject, user]]);
    assert.deepEqual(await pendingMoves(), []);
});

test('a move ends early only when the API says the pair is inactive for good', async (t) => {
    const { api, guest, signIn, readSession } = await setup(t);

    guest();
    api.status = 403;
    await signIn('u');

    for (const [status, code, kept] of [
        [403, 'forbidden', 1],
        [410, 'component_withdrawn', 1],
        [410, 'subject_inactive', 0],
    ] as const) {
        Object.assign(api, { status, code });
        await readSession();
        assert.equal((await pendingMoves()).length, kept, `${status} ${code}`);
    }

    assert.deepEqual([...api.owners], []);
});

test('a guest who signs in while account operations are off is moved once they are on', async (t) => {
    const { api, jar, guest, signIn, readSession } = await setup(t);

    process.env.V2_COMPONENT_ACCOUNTS_ENABLED = 'false';
    t.after(() => {
        process.env.V2_COMPONENT_ACCOUNTS_ENABLED = 'true';
    });

    const subject = guest();
    const user = await signIn('u');

    assert.equal(jar.has(GUEST_COOKIE), false);
    await readSession();
    assert.deepEqual(api.asked, []);

    process.env.V2_COMPONENT_ACCOUNTS_ENABLED = 'true';
    await readSession();
    assert.deepEqual([...api.owners], [[subject, user]]);
});

test('a browser with no guest records no move', async (t) => {
    const { api, jar, signIn, readSession } = await setup(t);

    await signIn('u');
    await readSession();
    assert.deepEqual(api.asked, []);
    assert.deepEqual([...jar.keys()], ['better-auth.session_token']);
});

test('a deletion from another browser first makes the move that was pending', async (t) => {
    const { api, browser, guest, signIn } = await setup(t);
    const subject = guest();

    api.status = 503;
    const user = await signIn('u');
    const other = browser();

    await other.signIn('u');
    api.asked.length = 0;

    // The move cannot be made, so nothing is deleted.
    assert.equal((await other.deleteAccount(503)).code, 'SHARES_NOT_REMOVED');
    assert.deepEqual([...new Set(api.asked)], [subject]);
    assert.deepEqual(await pendingMoves(), [subject]);
    assert.equal(await accounts(), 1);

    // A repeat finishes, and the guest's pages go with the account.
    api.status = 200;
    api.asked.length = 0;
    await other.deleteAccount();
    assert.deepEqual(api.asked, [subject, 'delete-account']);
    assert.deepEqual(api.deleted, [user]);
    assert.deepEqual([...api.owners], []);
    assert.deepEqual(await pendingMoves(), []);
    assert.equal(await accounts(), 0);
});

test('a deletion settles more pending moves than one pass asks for', async (t) => {
    const { api, signIn, deleteAccount } = await setup(t);
    const user = await signIn('u');

    await admin.query(
        `insert into guest_move (guest, user_id) select 'guest_' || n, $1 from generate_series(1, 45) n`,
        [user],
    );
    await deleteAccount();
    assert.equal(new Set(api.asked).size, 46);
    assert.equal(api.asked.at(-1), 'delete-account');
});

test('an account being deleted takes no guest, and the browser keeps it', async (t) => {
    const { api, jar, guest, signIn, signOut } = await setup(t);
    const user = await signIn('u');

    await signOut();

    const subject = guest();

    for (const column of ['deleting_at', 'components_deleted_at']) {
        await admin.query(`update "user" set ${column} = now()`);
        await signIn('u');
        assert.deepEqual(await pendingMoves(), [], column);
        assert.deepEqual(api.asked, [], column);
        assert.ok(jar.has(GUEST_COOKIE), column);
        await signOut();
        await admin.query(`update "user" set ${column} = null`);
    }

    await signIn('u');
    assert.deepEqual([...api.owners], [[subject, user]]);
    assert.equal(jar.has(GUEST_COOKIE), false);
});

test('a sign-in that cannot record the move leaves the guest on the browser', async (t) => {
    const { jar, guest, signIn } = await setup(t);

    guest();
    await admin.query('alter table guest_move rename to hidden');

    try {
        await assert.rejects(signIn('u'));
    } finally {
        await admin.query('alter table hidden rename to guest_move');
    }

    assert.deepEqual([...jar.keys()], [GUEST_COOKIE]);
});
