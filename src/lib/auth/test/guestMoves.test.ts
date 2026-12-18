/**
 * Guest moves through the site's own Better Auth settings (../auth.ts), its
 * hook included, on an in-memory database and one browser's cookies, against
 * a stubbed dfo-apis: whose account each guest's pages reach when a move
 * fails and several people share the browser.
 */
import '../../test/serverModules.ts';

import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test, { type TestContext } from 'node:test';

import { betterAuth } from 'better-auth';
import { memoryAdapter } from 'better-auth/adapters/memory';

const BASE = 'http://localhost:3000';
const APIS = 'http://apis.test';

Object.assign(process.env, {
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
const { GUEST_COOKIE, guestSubject, issueGuestCookie } = await import('../../tokens/guest.ts');

const idToken = `h.${btoa(JSON.stringify({ exp: 4_000_000_000 }))}.s`;

type SignInPath = 'email' | 'github';

const setup = (t: TestContext) => {
    t.mock.method(console, 'warn', () => {});
    outside.events.length = 0;

    const tables = {
        user: [] as { id: string; email: string }[],
        session: [],
        account: [],
        verification: [],
        apikey: [],
    };
    const auth = betterAuth({
        ...site.options,
        database: memoryAdapter(tables),
        rateLimit: { enabled: false },
    });

    // The API's answer to a move, the moves it was asked for, and the
    // account it gave each guest's pages to.
    const api = {
        status: 200,
        code: 'forbidden',
        asked: [] as string[],
        owners: new Map<string, string>(),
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

        assert.equal(url.pathname, '/internal/components/move-guest');

        const { user, guest } = JSON.parse(String(init?.body));

        api.asked.push(guest);
        if (api.status === 200 && !api.owners.has(guest)) api.owners.set(guest, user);

        return Response.json({ code: api.code }, { status: api.status });
    });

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

        return status === 200 ? response.json() : null;
    };

    return {
        api,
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

            return tables.user.find((user) => user.email === email)!.id;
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

const pendingCookies = (jar: Map<string, string>) =>
    [...jar.keys()].filter((name) => name.startsWith('dfo_guest_move'));

for (const path of ['email', 'github'] as const) {
    test(`a sign-in through ${path} moves the guest and clears its cookie`, async (t) => {
        const { api, jar, guest, signIn } = setup(t);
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

test('a pending move outlasts every refusal, with one attempt a session read', async (t) => {
    const { api, jar, guest, signIn, readSession } = setup(t);
    const subject = guest();

    api.status = 403;
    const user = await signIn('u');

    for (const status of [400, 403, 404, 410, 503]) {
        api.status = status;
        api.asked.length = 0;
        await readSession();
        assert.deepEqual(api.asked, [subject], String(status));
        assert.equal(pendingCookies(jar).length, 1, String(status));
    }

    api.status = 200;
    await readSession();
    assert.deepEqual([...api.owners], [[subject, user]]);
    assert.deepEqual(pendingCookies(jar), []);
});

test('a move ends early only when the API says the pair is inactive for good', async (t) => {
    const { api, jar, guest, signIn, readSession } = setup(t);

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
        assert.equal(pendingCookies(jar).length, kept, `${status} ${code}`);
    }

    assert.deepEqual([...api.owners], []);
});

test('a browser keeps the newest 20 pending moves, whoever they belong to', async (t) => {
    const { api, jar, guest, signIn, signOut } = setup(t);
    const start = Date.now();
    const subjects: string[] = [];

    t.mock.timers.enable({ apis: ['Date'], now: start });
    // Refused at once, where a 503 is tried again after a wait.
    api.status = 404;

    for (let index = 0; index < 22; index++) {
        t.mock.timers.setTime(start + index * 60_000);
        subjects.push(guest());
        await signIn(`u${index % 2}`);
        await signOut();
        assert.ok(pendingCookies(jar).length <= 20);
    }

    assert.deepEqual(
        new Set(pendingCookies(jar)),
        new Set(subjects.slice(2).map((subject) => `dfo_guest_move_${subject}`)),
    );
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
