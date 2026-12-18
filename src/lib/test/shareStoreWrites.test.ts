/**
 * The component switches on the share store: V2_COMPONENT_SHARE_WRITES_ENABLED
 * gates making a page, and an owner's writes to a page they have follow
 * V2_COMPONENTS_ENABLED.
 */
import './serverModules.ts';

import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { registerHooks } from 'node:module';
import test from 'node:test';

const PAGE = 'comp_00000000000000000000000001';
const APIS = 'http://apis.test';

const stubs = new Map([
    ['next/cache', 'export const revalidateTag = () => {};'],
    ['next/headers', 'export const headers = async () => new Headers();'],
    // A share the store keeps no write token for.
    [
        '@/lib/db',
        `const none = { from: () => none, where: () => none, limit: () => none, then: (done) => done([]) };
        export const db = { select: () => none };`,
    ],
]);

registerHooks({
    resolve(specifier, context, nextResolve) {
        const stub = stubs.get(specifier);

        return stub
            ? { url: `data:text/javascript,${encodeURIComponent(stub)}`, shortCircuit: true }
            : nextResolve(specifier, context);
    },
});

process.env.SEARCH_API_BASE = APIS;
process.env.DFO_TOKEN_ISSUER = 'https://site.test';
process.env.DFO_TOKEN_SIGNING_KEY = JSON.stringify({
    ...generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ format: 'jwk' }),
    kid: 'website-test',
});
process.env.V2_VISITOR_TOKENS_ENABLED = 'true';
delete process.env.V2_COMPONENT_SHARE_WRITES_ENABLED;

const { makeShare, writeOwnShare } = await import('../chat/shareStore.ts');

test('an owner withdraws and fixes a component page while new pages are paused', async (t) => {
    const calls: string[] = [];

    t.mock.method(globalThis, 'fetch', async (input: string | URL, init?: RequestInit) => {
        const { pathname } = new URL(input);
        const method = init?.method ?? 'GET';

        calls.push(`${method} ${pathname}`);

        return method === 'DELETE'
            ? new Response(null, { status: 204 })
            : Response.json(
                  {
                      id: PAGE,
                      kind: 'page',
                      revision: 1,
                      published: true,
                      created_at: '2026-12-17T00:00:00Z',
                      items: [],
                  },
                  { headers: { etag: '"one"' } },
              );
    });

    const write = (action: 'snapshot' | 'delete') =>
        writeOwnShare(new Headers(), { shareId: PAGE, userId: 'owner', action });

    process.env.V2_COMPONENTS_ENABLED = 'true';

    for (const [action, method] of [
        ['snapshot', 'PATCH'],
        ['delete', 'DELETE'],
    ] as const) {
        assert.equal(await write(action), 'done');
        assert.ok(calls.splice(0).includes(`${method} /v2/components/${PAGE}`), action);
    }

    // A new share still takes the v1 store.
    await makeShare(new Headers(), null, {
        kind: 'canvas',
        latest: true,
        title: 'T',
        cards: [{ component_id: PAGE, revision: 1 }],
        payload: {},
    }).catch(() => undefined);
    assert.deepEqual(calls.splice(0), ['POST /api/presentation/shares']);

    delete process.env.V2_COMPONENTS_ENABLED;
    assert.equal(await write('delete'), 'not_found');
    assert.deepEqual(calls, []);
});
