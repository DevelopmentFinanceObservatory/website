/**
 * A signing key stored badly, met by each route that mints a token and logs,
 * stores or rethrows what failed: no part of the key is in any of them. A
 * production server refuses to start with one.
 */
import '../../test/serverModules.ts';

import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { registerHooks } from 'node:module';
import test, { type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { apisReplies, versionFacts } from '../../test/contractBodies.ts';
import { setEnv } from '../../test/siteProof.ts';

const SECRET = 'SECRETSECRETSECRET';
// The first fails in JSON.parse, whose message quotes it, the second in
// createPrivateKey.
const KEYS = [
    `{"kty":"EC","d":${SECRET}}`,
    JSON.stringify({ kty: 'EC', crv: 'P-256', kid: 'test', x: 'AA', y: 'AA', d: SECRET }),
];
const DIGEST = 'a4'.repeat(32);
const CARD = 'comp_00000000000000000000000001';

Object.assign(process.env, {
    SEARCH_API_BASE: 'http://127.0.0.1:29998',
    TRUSTED_PROXY_HOPS: '0',
    CALLER_HMAC_KEY: 'test-hmac-key',
    DFO_TOKEN_ISSUER: 'https://site.test',
});

const STANDINS: Record<string, string> = {
    '@/lib/auth/session': 'export const getUser = async () => null;',
    '@/lib/events/track': 'export const track = async () => {}; export const userWho = () => ({});',
    // Sentry's Next build does not load outside Next.
    '@sentry/nextjs': 'export const captureRequestError = () => {};',
    '../sentry.server.config': '',
};

registerHooks({
    resolve(specifier, context, nextResolve) {
        const standin = STANDINS[specifier];

        return standin !== undefined
            ? { url: `data:text/javascript,${encodeURIComponent(standin)}`, shortCircuit: true }
            : nextResolve(specifier, context);
    },
});

const { NextRequest } = await import('next/server.js');
const { issueGuestCookie } = await import('../guest.ts');
const { mintLibraryToken } = await import('../sign.ts');
const { settleShare, takeDownShare } = await import('../../library/withdraw.ts');
const pin = await import('../../../app/api/download-pin/route.ts');
const share = await import('../../../app/api/share/route.ts');
const download = await import('../../../app/s/[id]/download/route.ts');

const request = (path: string, body?: object) =>
    new NextRequest(`https://site.test${path}`, {
        method: body ? 'POST' : 'GET',
        headers: {
            'x-forwarded-for': '203.0.113.7',
            cookie: `dfo_guest=${issueGuestCookie('test-hmac-key')}`,
        },
        body: body && JSON.stringify(body),
    });

/** Everything a person could read of a thrown value, its cause included. */
const textOf = (value: unknown): string =>
    value instanceof Error
        ? `${value.name} ${value.message} ${value.stack} ${textOf(value.cause)}`
        : typeof value === 'object' && value !== null
          ? Object.values(value).map(textOf).join(' ')
          : String(value);

const answerOf = async (response: Response) => `${response.status} ${await response.text()}`;

const callers: Record<string, () => Promise<string>> = {
    'the download pin': async () =>
        answerOf(
            await pin.POST(
                request('/api/download-pin', {
                    specId: 'spec_a1110000000000000000000000000000',
                    contentVersion: 'cv_b1110000000000000000000000000000',
                    keep: `sha256:${DIGEST}`,
                }),
            ),
        ),
    'the share download': async () =>
        answerOf(
            await download.GET(request(`/s/${CARD}/download?revision=1`), {
                params: Promise.resolve({ id: CARD }),
            }),
        ),
    'a Library withdrawal': async () => {
        const reasons: string[] = [];

        await settleShare(
            {
                takeDown: (held) =>
                    takeDownShare(
                        () => ({ base: 'http://127.0.0.1:29998', fetch, nameCaller: () => {} }),
                        held,
                        mintLibraryToken,
                    ),
                keepForCleanup: async ({ reason }) => void reasons.push(reason),
            },
            { shareId: CARD, writeToken: 'component-owner:admin' },
            'admin',
        );
        assert.equal(reasons.length, 1);

        return reasons[0]!;
    },
    'a new share': () =>
        share
            .POST(
                request('/api/share', {
                    kind: 'card',
                    mode: 'live',
                    cardId: 'w1',
                    conversation: {
                        id: 'c1',
                        title: 'A card',
                        messages: [],
                        removedIds: [],
                        widgets: [
                            {
                                id: 'w1',
                                kind: 'table',
                                turn: 1,
                                title: 'A card',
                                ref: { component_id: CARD, revision: 1 },
                            },
                        ],
                    },
                }),
            )
            .then(answerOf, textOf),
};

const quiet = (t: TestContext): string[] => {
    const logged: string[] = [];

    for (const level of ['error', 'warn', 'log'] as const) {
        t.mock.method(console, level, (...args: unknown[]) => {
            logged.push(args.map(textOf).join(' '));
        });
    }

    return logged;
};

for (const [caller, call] of Object.entries(callers)) {
    test(`${caller} gives away no part of a malformed signing key`, async (t) => {
        const logged = quiet(t);

        // The download pin reads its version before it mints. Nothing else is
        // sent without a token.
        t.mock.method(
            globalThis,
            'fetch',
            apisReplies(async (url: string | URL) => {
                assert.equal(
                    new URL(url).pathname,
                    '/v2/datasets/spec_a1110000000000000000000000000000/versions/cv_b1110000000000000000000000000000',
                );

                return Response.json(
                    versionFacts({
                        id: 'cv_b1110000000000000000000000000000',
                        dataset: 'spec_a1110000000000000000000000000000',
                        files: { csv: { href: 'csv', bytes: 42, sha256: DIGEST, state: 'stored' } },
                    }),
                );
            }),
        );

        for (const key of KEYS) {
            process.env.DFO_TOKEN_SIGNING_KEY = key;
            logged.length = 0;

            const seen = [await call(), ...logged].join('\n');

            // The failure under test is the key's.
            assert.match(seen, /P-256 private JWK/);
            assert.doesNotMatch(seen, /SECRET/);
        }
    });
}

const jwkOf = (namedCurve: string): Record<string, unknown> => ({
    ...generateKeyPairSync('ec', { namedCurve }).privateKey.export({ format: 'jwk' }),
    kid: 'test',
});

test('a production server starts only with a key that signs, and a local one warns', async (t) => {
    setEnv(t, {
        NEXT_RUNTIME: 'nodejs',
        DOCS_CORPUS_DIR: fileURLToPath(new URL('../../docs/test/fixtures/corpus', import.meta.url)),
        API_KEYS_ENABLED: 'false',
        API_KEY_TAG_SECRETS: undefined,
        API_KEY_INTROSPECTION_ACCOUNTS: undefined,
        API_KEY_INTROSPECTION_AUDIENCE: undefined,
        // register() reads the database settings after the key and refuses to go on without them.
        DATABASE_URL: undefined,
        WEBSITE_DB_INSTANCE_CONNECTION_NAME: undefined,
        DFO_TOKEN_SIGNING_KEY: undefined,
        NODE_ENV: undefined,
    });

    const { register } = await import('../../../instrumentation.ts');
    const logged = quiet(t);
    const good = jwkOf('P-256');
    const refused: [string, string][] = [
        ...KEYS.map((key, index): [string, string] => [`malformed key ${index}`, key]),
        ['no kid', JSON.stringify({ ...good, kid: undefined })],
        ['another curve', JSON.stringify(jwkOf('P-384'))],
        ['truncated JSON', JSON.stringify(good).slice(0, -20)],
        ["another key's public half", JSON.stringify({ ...good, d: jwkOf('P-256').d })],
    ];

    for (const [label, key] of refused) {
        process.env.DFO_TOKEN_SIGNING_KEY = key;
        logged.length = 0;

        process.env = { ...process.env, NODE_ENV: 'production' };
        const failure = await register().then(() => null, textOf);

        assert.match(failure ?? '', /DFO_TOKEN_SIGNING_KEY cannot sign/, label);

        process.env = { ...process.env, NODE_ENV: 'development' };
        await register();
        assert.ok(
            logged.some((line) => line.startsWith('DFO_TOKEN_SIGNING_KEY cannot sign')),
            label,
        );

        const seen = [failure, ...logged].join('\n');

        for (const part of [SECRET, key, good.d, good.x]) {
            assert.ok(!seen.includes(String(part)), label);
        }
    }

    process.env = {
        ...process.env,
        NODE_ENV: 'production',
        DFO_TOKEN_SIGNING_KEY: JSON.stringify(good),
    };
    await assert.rejects(register(), /No runtime database configuration/);

    // With keys on, dfo-apis checks each key by asking this server.
    const keysOn = {
        ...process.env,
        API_KEYS_ENABLED: 'true',
        API_KEY_TAG_SECRETS: 'test-secret-of-at-least-32-characters',
        API_KEY_INTROSPECTION_ACCOUNTS: 'apis@example.iam.gserviceaccount.com',
    };
    process.env = keysOn;
    await assert.rejects(register(), /API_KEY_INTROSPECTION_AUDIENCE must be set/);

    process.env = { ...keysOn, API_KEY_INTROSPECTION_AUDIENCE: 'https://site.test' };
    await assert.rejects(register(), /No runtime database configuration/);
});
