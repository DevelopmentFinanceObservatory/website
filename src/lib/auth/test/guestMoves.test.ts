/**
 * Guest moves on a real Better Auth with an in-memory database and one
 * browser's cookies, against a stubbed dfo-apis: whose account each guest's
 * pages reach when a move fails and several people share the browser.
 */
import '../../test/serverModules.ts';

import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';

import { betterAuth } from 'better-auth';
import { memoryAdapter } from 'better-auth/adapters/memory';
import { createAuthMiddleware } from 'better-auth/api';

const BASE = 'http://localhost:3000';
const APIS = 'http://apis.test';

process.env.CALLER_HMAC_KEY = 'test-hmac-key';
process.env.SEARCH_API_BASE = APIS;
// The account operations take the workload's own identity, which only a
// Cloud Run service has.
process.env.K_SERVICE = 'site';
process.env.V2_COMPONENT_ACCOUNTS_ENABLED = 'true';

const { settleGuestMoves } = await import('../guestMoves.ts');
const { GUEST_COOKIE, guestSubject, issueGuestCookie } = await import('../../tokens/guest.ts');

const idToken = `h.${btoa(JSON.stringify({ exp: 4_000_000_000 }))}.s`;

const setup = (t: TestContext) => {
    t.mock.method(console, 'warn', () => {});

    const auth = betterAuth({
        baseURL: BASE,
        secret: 'a-test-secret-long-enough-for-better-auth',
        database: memoryAdapter({ user: [], session: [], account: [], verification: [] }),
        emailAndPassword: { enabled: true },
        rateLimit: { enabled: false },
        hooks: {
            after: createAuthMiddleware(async (ctx) => {
                const signIn = ctx.path.startsWith('/sign-') ? ctx.context.newSession : null;
                const user =
                    signIn?.user ??
                    (ctx.path === '/get-session' ? ctx.context.session?.user : null);

                if (user) await settleGuestMoves(ctx, { user: user.id, signIn: signIn !== null });
            }),
        },
    });

    // The API's answer to a move, the moves it was asked for, and the
    // account it gave each guest's pages to.
    const api = {
        status: 200,
        asked: [] as string[],
        owners: new Map<string, string>(),
    };

    t.mock.method(globalThis, 'fetch', async (input: string | URL, init?: RequestInit) => {
        const url = new URL(input);

        if (url.origin !== APIS) return new Response(idToken);

        assert.equal(url.pathname, '/internal/components/move-guest');

        const { user, guest } = JSON.parse(String(init?.body));

        api.asked.push(guest);
        if (api.status === 200 && !api.owners.has(guest)) api.owners.set(guest, user);

        return new Response(null, { status: api.status });
    });

    const jar = new Map<string, string>();
    const call = async (path: string, body?: object) => {
        const response = await auth.handler(
            new Request(`${BASE}/api/auth${path}`, {
                method: body ? 'POST' : 'GET',
                headers: {
                    origin: BASE,
                    'content-type': 'application/json',
                    cookie: [...jar].map(([name, value]) => `${name}=${value}`).join('; '),
                },
                body: body && JSON.stringify(body),
            }),
        );

        assert.equal(response.status, 200, path);

        for (const line of response.headers.getSetCookie()) {
            const [, name, value] = /^([^=]+)=([^;]*)/.exec(line)!;

            if (/max-age=0/i.test(line)) jar.delete(name!);
            else jar.set(name!, value!);
        }

        return response.json();
    };

    return {
        api,
        jar,
        /** Signs a person up, or in when they have an account, and answers their id. */
        signIn: async (name: string): Promise<string> => {
            const credentials = { email: `${name}@one.test`, password: 'a-long-password' };
            const known = people.has(name);

            people.add(name);

            return (
                await call(known ? '/sign-in/email' : '/sign-up/email', {
                    ...credentials,
                    ...(known ? {} : { name }),
                })
            ).user.id;
        },
        signOut: () => call('/sign-out', {}),
        readSession: () => call('/get-session'),
        /** Registers a guest on the browser and answers its subject. */
        guest: (): string => {
            const cookie = issueGuestCookie('test-hmac-key');

            jar.set(GUEST_COOKIE, cookie);

            return guestSubject(new Headers({ cookie: `${GUEST_COOKIE}=${cookie}` }))!;
        },
    };
};

const people = new Set<string>();

test.beforeEach(() => people.clear());

const pendingCookies = (jar: Map<string, string>) =>
    [...jar.keys()].filter((name) => name.startsWith('dfo_guest_move'));

test('a later guest never reaches the next person after an earlier move failed', async (t) => {
    const { api, jar, guest, signIn, signOut } = setup(t);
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
    assert.deepEqual(pendingCookies(jar), []);
});

test("another person's sign-in keeps a pending move and moves only their own guest", async (t) => {
    const { api, jar, guest, signIn, signOut, readSession } = setup(t);
    const first = guest();

    api.status = 503;
    const user = await signIn('u');
    await signOut();

    const other = guest();

    api.status = 200;
    const visitor = await signIn('v');
    await readSession();
    assert.deepEqual([...api.owners], [[other, visitor]]);
    assert.equal(pendingCookies(jar).length, 1);
    await signOut();

    await signIn('u');
    assert.equal(api.owners.get(first), user);
    assert.deepEqual(pendingCookies(jar), []);
});

test('a session read makes one attempt, and a permanent refusal ends the move', async (t) => {
    const { api, jar, guest, signIn, readSession } = setup(t);

    for (const [status, pending] of [
        [403, 0],
        [404, 0],
        [410, 0],
        [503, 1],
    ] as const) {
        guest();
        api.status = 503;
        await signIn(`u${status}`);
        assert.equal(pendingCookies(jar).length, 1);

        api.status = status;
        api.asked.length = 0;
        await readSession();
        assert.equal(api.asked.length, 1, String(status));
        assert.equal(pendingCookies(jar).length, pending, String(status));
    }
});

test('a guest who signs in while account operations are off is moved once they are on', async (t) => {
    const { api, jar, guest, signIn, readSession } = setup(t);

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

test('a pair is read only from its own signed cookie, until it expires', async (t) => {
    const { api, jar, guest, signIn, signOut, readSession } = setup(t);

    guest();
    api.status = 503;
    await signIn('u');
    api.asked.length = 0;

    const [name] = pendingCookies(jar);
    const value = jar.get(name!)!;

    jar.delete(name!);
    jar.set(`dfo_guest_move_guest_${'a'.repeat(26)}`, value);
    jar.set(`dfo_guest_move_guest_${'b'.repeat(26)}`, value.replace(/.{10}$/, 'AAAAAAAAA%3D'));
    await readSession();
    assert.deepEqual(api.asked, []);

    jar.set(name!, value);
    await readSession();
    assert.equal(api.asked.length, 1);

    api.asked.length = 0;
    await signOut();
    t.mock.timers.enable({ apis: ['Date'], now: Date.now() + 31 * 24 * 60 * 60 * 1000 });
    await signIn('u');
    assert.deepEqual(api.asked, []);
});

test('a browser with no guest gets no move cookie', async (t) => {
    const { api, jar, signIn, readSession } = setup(t);

    await signIn('u');
    await readSession();
    assert.deepEqual(api.asked, []);
    assert.deepEqual([...jar.keys()], ['better-auth.session_token']);
});
