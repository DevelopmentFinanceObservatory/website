/** `/s/<id>/download`: the version a component's revision serves, and the caller each read names. */
import '../../../lib/test/serverModules.ts';

import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';

import {
    CACHE,
    COMPONENT_BASE,
    componentJson,
    datasetRef,
    problemReply,
    versionFacts,
} from '../../../lib/test/contractBodies.ts';
import type { DatasetFormat } from '../../../lib/search/searchClient.ts';

Object.assign(process.env, {
    SEARCH_API_BASE: 'https://apis.test',
    TRUSTED_PROXY_HOPS: '0',
    CALLER_HMAC_KEY: 'test-hmac-key',
    DFO_CALLER_PRINCIPAL: 'principal-secret',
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
const data = await import('../../api/v1/studio/components/[id]/revisions/[revision]/data/route.ts');
const { fetchCardData, fetchDataFile } = await import('../../../lib/studio/cardDownload.ts');
const { sharedComponentFileHref } = await import('../../../lib/components/paths.ts');
const { DATASET_FORMATS } = await import('../../../lib/search/searchClient.ts');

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

for (const [mode, read] of [
    ['live', `/v2/datasets/${SPEC}/versions`],
    ['snapshot', `/v2/datasets/${SPEC}/versions/${FIRST}`],
] as const) {
    test(`a ${mode} search share's download names the reader to the API`, async (t) => {
        const id = 'OldS1234';
        const asked: [string, boolean][] = [];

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

test('a card downloads every format its dialog offers, and a refusal says what went wrong', async (t) => {
    const site = 'https://site.test';
    const VERSION = `/v2/datasets/${SPEC}/versions/${FIRST}`;
    const listed = (names: string[], state: object) =>
        Object.fromEntries(
            names.map((name) => [
                name,
                {
                    href: `${VERSION}/data?format=${name}`,
                    ...(['csv', 'parquet'].includes(name)
                        ? { bytes: 42, sha256: 'c5'.repeat(32) }
                        : {}),
                    ...state,
                },
            ]),
        );
    const stored = listed(['csv', 'xlsx', 'parquet', 'bundle'], { state: 'stored' });
    let files = stored;
    let refusal: Response | null = null;

    // The browser's fetch on the site, which follows each redirect, and the site's reads of the API.
    t.mock.method(globalThis, 'fetch', async (input: string | URL, init?: RequestInit) => {
        const url = new URL(input, site);
        const { pathname, searchParams } = url;

        if (pathname.startsWith('/s/')) {
            const answer = await GET(new NextRequest(url, { headers: init?.headers }), {
                params: Promise.resolve({ id: CARD }),
            });

            return answer.status === 302 ? new Response(answer.headers.get('location')) : answer;
        }

        if (pathname.startsWith('/api/studio/')) {
            const [, , , , id = '', , revision = ''] = pathname.split('/');
            const { headers } = await data.GET(new NextRequest(url), {
                params: Promise.resolve({ id, revision }),
            });
            const answer = await GET(
                new NextRequest(new URL(headers.get('location') ?? '', site), {
                    headers: init?.headers,
                }),
                { params: Promise.resolve({ id }) },
            );

            return answer.status === 302 ? new Response(answer.headers.get('location')) : answer;
        }

        if (pathname === `/v2/components/${CARD}`) {
            return componentJson({
                ...COMPONENT_BASE,
                id: CARD,
                kind: 'line',
                source: { dataset: datasetRef(SPEC), version: FIRST },
                revisions: [{ revision: 1, version: FIRST, created_at: '2026-12-17T00:00:00Z' }],
                links: { version_data: `${VERSION}/data?format=csv` },
            });
        }

        return pathname === VERSION
            ? Response.json(versionFacts({ id: FIRST, dataset: SPEC, files }), {
                  headers: { 'cache-control': CACHE.short },
              })
            : (refusal ??
                  new Response(null, {
                      status: 302,
                      headers: {
                          location: `https://storage.test/${searchParams.get('format')}`,
                          'cache-control': 'no-store',
                          'access-control-allow-origin': '*',
                      },
                  }));
    });

    const waits: number[] = [];
    const sleep = async (ms: number) => {
        waits.push(ms);
        files = stored;
    };
    const download = async (format: DatasetFormat) => {
        const { blob, fileName } = await fetchCardData(
            { component_id: CARD, revision: 1 },
            { format, bundle: true },
            { sleep },
        );

        return [await blob.text(), fileName];
    };

    for (const { id } of DATASET_FORMATS) {
        assert.deepEqual(
            await download(id),
            id === 'csv'
                ? ['https://storage.test/bundle', `${CARD}.r1.zip`]
                : [`https://storage.test/${id}`, `${CARD}.r1.${id}`],
        );
    }

    files = { ...stored, ...listed(['xlsx'], { state: 'pending', ready_in: 8 }) };
    assert.deepEqual(await download('xlsx'), ['https://storage.test/xlsx', `${CARD}.r1.xlsx`]);
    assert.deepEqual(waits, [8_000]);

    // The links of a share page and an embed serve the same files, and wait as long.
    const card = { id: CARD, revision: 1 };
    const linked = async (format: DatasetFormat) => {
        const { blob } = await fetchDataFile(sharedComponentFileHref(format, card, card, FIRST), {
            format,
            fallbackName: format,
            sleep,
        });

        return blob.text();
    };

    for (const { id } of DATASET_FORMATS) {
        assert.equal(await linked(id), `https://storage.test/${id}`);
    }

    files = { ...stored, ...listed(['parquet'], { state: 'pending', ready_in: 5 }) };
    assert.equal(await linked('parquet'), 'https://storage.test/parquet');
    assert.deepEqual(waits, [8_000, 5_000]);

    files = listed(['csv', 'parquet', 'bundle'], { state: 'stored' });
    await assert.rejects(download('xlsx'), {
        code: 'format_unavailable',
        message: /no Excel file/,
    });

    files = stored;
    refusal = problemReply(429, 'allowance_exhausted', {}, { 'Retry-After': '40000' });
    await assert.rejects(download('xlsx'), { code: 'allowance_exhausted' });
    refusal = problemReply(401, 'unauthenticated', { cause: 'build_over_anonymous_cap' });
    await assert.rejects(download('xlsx'), { code: 'unauthenticated', message: /Sign in/ });
});
