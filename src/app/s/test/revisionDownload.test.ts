/** `/s/<id>/download`: the version a component's revision serves, and the caller each read names. */
import '../../../lib/test/serverModules.ts';

import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';

import {
    COMPONENT_BASE,
    componentJson,
    datasetRef,
    problemReply,
} from '../../../lib/test/contractBodies.ts';

Object.assign(process.env, {
    SEARCH_API_BASE: 'https://apis.test',
    TRUSTED_PROXY_HOPS: '0',
    CALLER_HMAC_KEY: 'test-hmac-key',
    DFO_CALLER_PRINCIPAL: 'principal-secret',
    V2_COMPONENTS_ENABLED: 'true',
});

registerHooks({
    resolve: (specifier, context, nextResolve) =>
        specifier === '@/lib/auth/session'
            ? {
                  url: 'data:text/javascript,export const getUser = async () => null;',
                  shortCircuit: true,
              }
            : // The share is read inside a Next request scope.
              specifier === 'next/headers'
              ? {
                    url: 'data:text/javascript,export const headers = async () => new Headers();',
                    shortCircuit: true,
                }
              : nextResolve(specifier, context),
});

const { NextRequest } = await import('next/server.js');
const { GET } = await import('../[id]/download/route.ts');

const CARD = 'comp_00000000000000000000000001';
const SPEC = `spec_${'a'.repeat(32)}`;
const FIRST = `cv_${'1'.repeat(32)}`;
const SECOND = `cv_${'2'.repeat(32)}`;

test("a component's download reads the version of the revision asked for", async (t) => {
    const asked: string[] = [];
    const entry = (revision: number, version: string) => ({
        revision,
        version,
        created_at: '2026-12-17T00:00:00Z',
    });

    t.mock.method(console, 'error', () => {});
    t.mock.method(globalThis, 'fetch', async (input: string | URL, init?: RequestInit) => {
        const { pathname, searchParams } = new URL(input);

        if (pathname !== `/v2/components/${CARD}`) {
            const headers = new Headers(init?.headers);

            asked.push(pathname);
            assert.equal(headers.get('x-dfo-caller-principal'), 'principal-secret');
            assert.match(headers.get('x-dfo-caller') ?? '', /^ip:[0-9a-f]{32}$/);

            return problemReply(404, 'version_unknown');
        }

        const component = {
            ...COMPONENT_BASE,
            id: CARD,
            kind: 'line',
            source: { dataset: datasetRef(SPEC) },
        };

        // Only the current revision states what it is drawn on, and only it lists the others.
        return componentJson(
            searchParams.get('revision') === '1'
                ? { ...component, revisions: [entry(1, FIRST)] }
                : {
                      ...component,
                      revision: 2,
                      revisions: [entry(1, FIRST), entry(2, FIRST)],
                      drawn_on: { version: SECOND, since: '2026-12-18T00:00:00Z' },
                  },
        );
    });

    for (const [revision, version] of [
        [1, FIRST],
        [2, SECOND],
    ] as const) {
        await GET(
            new NextRequest(`https://site.test/s/${CARD}/download?revision=${revision}`, {
                headers: { 'x-forwarded-for': '203.0.113.7' },
            }),
            { params: Promise.resolve({ id: CARD }) },
        );
        assert.deepEqual(asked.splice(0), [`/v2/datasets/${SPEC}/versions/${version}`]);
    }
});

// A stored share's download is read on /v2 once the v2 search is on.
for (const [mode, read] of [
    ['live', `/v2/datasets/${SPEC}/versions`],
    ['snapshot', `/v2/datasets/${SPEC}/versions/${FIRST}`],
] as const) {
    test(`a ${mode} search share's download names the reader to the API`, async (t) => {
        const id = 'OldS1234';
        const env = {
            LIVE_REFRESH_PRINCIPAL: 'refresh-secret',
            V2_VERSIONS_ENABLED: 'true',
            V2_SEARCH_ENABLED: 'true',
        };
        const asked: [string, boolean][] = [];

        Object.assign(process.env, env);
        t.after(() => Object.keys(env).forEach((key) => delete process.env[key]));
        t.mock.method(console, 'error', () => {});
        t.mock.method(globalThis, 'fetch', async (input: string | URL, init?: RequestInit) => {
            const { pathname } = new URL(input);
            const headers = new Headers(init?.headers);

            if (!pathname.startsWith('/v2/')) {
                return Response.json(
                    {
                        id,
                        kind: 'search',
                        mode,
                        title: 'Aid',
                        revision: 1,
                        slots: [],
                        created_at: '2026-10-25T00:00:00Z',
                        payload: {
                            query: 'Aid',
                            parts: [{ part_index: 0, spec_id: SPEC, content_version: FIRST }],
                        },
                    },
                    { headers: { 'cache-control': 'no-store' } },
                );
            }

            asked.push([
                pathname,
                headers.get('x-dfo-caller-principal') === 'principal-secret' &&
                    /^ip:[0-9a-f]{32}$/.test(headers.get('x-dfo-caller') ?? ''),
            ]);

            return problemReply(404, mode === 'live' ? 'dataset_unknown' : 'not_found');
        });

        await GET(
            new NextRequest(`https://site.test/s/${id}/download`, {
                headers: { 'x-forwarded-for': '203.0.113.7' },
            }),
            { params: Promise.resolve({ id }) },
        );
        assert.deepEqual(asked, [[read, true]]);
    });
}
