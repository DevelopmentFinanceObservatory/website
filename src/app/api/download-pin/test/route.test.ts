import '../../../../lib/test/serverModules.ts';

import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, verify } from 'node:crypto';
import { registerHooks } from 'node:module';
import test from 'node:test';
import {
    apisReplies,
    COMPONENT_BASE,
    componentJson,
    datasetRef,
    problemReply,
    versionFacts,
} from '../../../../lib/test/contractBodies.ts';
import { THIS_VERSION_WITHDRAWN, WITHDRAWN_TEXT } from '../../../../lib/search/withdrawn.ts';

const DATASET = 'spec_a1110000000000000000000000000000';
const VERSION = 'cv_b1110000000000000000000000000000';
const DIGEST = 'a4'.repeat(32);
const BASE = 'http://127.0.0.1:29997';
const FACTS = `/v2/datasets/${DATASET}/versions/${VERSION}`;
const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });

process.env.SEARCH_API_BASE = BASE;
process.env.TRUSTED_PROXY_HOPS = '0';
process.env.DFO_TOKEN_ISSUER = 'https://site.test';
process.env.DFO_TOKEN_SIGNING_KEY = JSON.stringify({
    ...privateKey.export({ format: 'jwk' }),
    kid: 'website-test',
});

registerHooks({
    resolve(specifier, context, nextResolve) {
        if (specifier === '@/lib/auth/session') {
            return {
                url: "data:text/javascript,export const getUser = () => { throw Error('unexpected session read'); };",
                shortCircuit: true,
            };
        }

        return nextResolve(specifier, context);
    },
});

const { NextRequest } = await import('next/server.js');
const { POST } = await import('../route.ts');

test('bundle pin cites with the website credential, after matching the stored digest', async (t) => {
    const calls: string[] = [];
    let createStatus = 201;
    let gone: 'version_withdrawn' | 'version_replaced' | null = null;
    let retention: 'temporary' | 'permanent' = 'temporary';
    const keys: (string | null)[] = [];
    const bodies: string[] = [];

    t.mock.method(
        globalThis,
        'fetch',
        apisReplies(async (url: string | URL, init?: RequestInit) => {
            const { origin, pathname } = new URL(url);

            assert.equal(origin, BASE);
            calls.push(pathname);

            if (pathname === FACTS) {
                assert.equal(new Headers(init?.headers).get('authorization'), null);

                if (gone) return problemReply(410, gone);

                return Response.json(
                    versionFacts({
                        id: VERSION,
                        dataset: DATASET,
                        files: {
                            csv: {
                                href: `${FACTS}/data?format=csv`,
                                bytes: 42,
                                sha256: DIGEST,
                                state: 'stored',
                            },
                        },
                        retention,
                        ...(retention === 'temporary'
                            ? { expires_at: '2027-01-17T00:00:00Z' }
                            : {}),
                    }),
                );
            }

            assert.equal(pathname, '/v2/components');
            assert.equal(init?.method, 'POST');
            assert.deepEqual(JSON.parse(String(init?.body)), {
                kind: 'citation',
                source: { dataset: DATASET, version: VERSION },
            });

            const headers = new Headers(init?.headers);
            const [header, claims, signature] = (headers.get('authorization') ?? '')
                .slice(7)
                .split('.');

            assert.ok(header && claims && signature);
            assert.equal(headers.has('x-dfo-principal'), false);
            keys.push(headers.get('idempotency-key'));
            bodies.push(String(init?.body));
            assert.equal(
                verify(
                    'sha256',
                    Buffer.from(`${header}.${claims}`),
                    { key: publicKey, dsaEncoding: 'ieee-p1363' },
                    Buffer.from(signature, 'base64url'),
                ),
                true,
            );
            const token = JSON.parse(Buffer.from(claims, 'base64url').toString());
            assert.equal(token.sub, 'website');
            assert.equal(token.tier, 'first-party');
            assert.equal(token.scope, 'components');

            return createStatus === 201
                ? componentJson(
                      {
                          ...COMPONENT_BASE,
                          id: 'comp_01J00000000000000000000001',
                          kind: 'citation',
                          source: { dataset: datasetRef(DATASET), version: VERSION },
                      },
                      { status: 201 },
                  )
                : problemReply(createStatus, 'service_unavailable');
        }),
    );

    const pin = (digest = DIGEST) =>
        POST(
            new NextRequest('https://site.test/api/download-pin', {
                method: 'POST',
                headers: { authorization: 'Bearer visitor', 'x-dfo-principal': 'untrusted' },
                body: JSON.stringify({
                    specId: DATASET,
                    contentVersion: VERSION,
                    keep: `sha256:${digest}`,
                }),
            }),
        );

    assert.equal((await pin('03'.repeat(32))).status, 409);
    assert.deepEqual(calls.splice(0), [FACTS]);

    createStatus = 503;
    assert.equal((await pin()).status, 502);
    assert.deepEqual(calls.splice(0), [FACTS, '/v2/components']);

    createStatus = 201;
    assert.equal((await pin()).status, 204);
    assert.deepEqual(calls, [FACTS, '/v2/components']);
    // The retry repeats the first try's create.
    assert.equal(keys.length, 2);
    assert.equal(keys[0], createHash('sha256').update(bodies[0]!).digest('base64url'));
    assert.equal(keys[1], keys[0]);

    // A refused credential is logged as such and left for a later download.
    const logged = t.mock.method(console, 'error', () => {});
    createStatus = 401;
    assert.equal((await pin()).status, 502);
    // The first two calls are the 201's above.
    assert.deepEqual(calls.splice(0), [FACTS, '/v2/components', FACTS, '/v2/components']);
    assert.match(
        String((logged.mock.calls.at(-1)!.arguments[1] as { cause?: unknown }).cause),
        /citation credential \(401\)/,
    );

    // A permanent version is cited already, so no create is sent.
    retention = 'permanent';
    assert.equal((await pin()).status, 204);
    assert.deepEqual(calls, [FACTS]);

    // The browser takes a 4xx as final, so a withdrawn version is asked once.
    // One with a successor was withdrawn too, and that successor is another version.
    for (const [code, detail] of [
        ['version_withdrawn', WITHDRAWN_TEXT],
        ['version_replaced', THIS_VERSION_WITHDRAWN],
    ] as const) {
        gone = code;

        const refused = await pin();
        const body = await refused.json();

        assert.equal(refused.status, 410);
        assert.deepEqual(
            [body.code, body.detail, body.retryable],
            ['version_withdrawn', detail, false],
        );
    }
});

test('a pin that names no file, from a page loaded before /v2 downloads, answers a removal', async (t) => {
    const sent = t.mock.method(globalThis, 'fetch', () => assert.fail('the API was called'));
    const refused = await POST(
        new NextRequest('https://site.test/api/download-pin', {
            method: 'POST',
            body: JSON.stringify({ specId: DATASET, contentVersion: VERSION, definition: null }),
        }),
    );

    assert.equal(refused.status, 410);
    assert.equal((await refused.json()).code, 'route_removed');
    assert.equal(sent.mock.callCount(), 0);
});
