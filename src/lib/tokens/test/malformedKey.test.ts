/**
 * A signing key stored badly, met by each route that mints a token and logs,
 * stores or rethrows what failed: no part of the key is in any of them.
 */
import '../../test/serverModules.ts';

import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test, { type TestContext } from 'node:test';
import { apisReplies, versionFacts } from '../../test/contractBodies.ts';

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
    V2_VISITOR_TOKENS_ENABLED: 'true',
    V2_COMPONENTS_ENABLED: 'true',
    V2_COMPONENT_SHARE_WRITES_ENABLED: 'true',
    V2_DOWNLOAD_CITATIONS_ENABLED: 'true',
});

const STANDINS: Record<string, string> = {
    '@/lib/auth/session': 'export const getUser = async () => null;',
    '@/lib/events/track': 'export const track = async () => {}; export const userWho = () => ({});',
};

registerHooks({
    resolve(specifier, context, nextResolve) {
        const standin = STANDINS[specifier];

        return standin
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
