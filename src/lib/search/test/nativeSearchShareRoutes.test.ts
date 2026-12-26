import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { after, before, test } from 'node:test';

import { build } from 'esbuild';
import { apisCall } from '../../apis/call.ts';
import {
    apisReplies,
    CACHE,
    COMPONENT_BASE,
    componentJson,
    problemReply,
    versionFacts,
} from '../../test/contractBodies.ts';
import { contractExempt } from '../../test/contractReplies.ts';

const REPO = join(import.meta.dirname, '../../../..');
const ID = 'comp_00000000000000000000000001';
const DATASET = `spec_${'2'.repeat(32)}`;
const VERSION = `cv_${'3'.repeat(32)}`;
const SHA = 'f'.repeat(64);
const BASE = 'https://apis.test';
const PAGE = `/v2/components/${ID}`;
const FACTS = `/v2/datasets/${DATASET}/versions/${VERSION}`;

type Route = (request: Request & { nextUrl?: URL }, ctx: Context) => Promise<Response>;
type Context = { params: Promise<{ id: string }> };
type Harness = { fetch: typeof fetch; withdrawn: boolean };
const harness = {} as Harness;
(globalThis as { nativeSearchShareHarness?: Harness }).nativeSearchShareHarness = harness;

const stubs: Record<string, string> = {
    'next/cache': 'export const revalidateTag = () => {};',
    'next/headers': 'export const headers = async () => new Headers();',
    'next/navigation': `
        export const notFound = () => { throw new Error('notFound'); };
        export const redirect = (target) => { throw new Error(target); }; `,
    'next/server': `
        export const after = () => {};
        export class NextResponse extends Response {} `,
    'server-only': '',
    '@/lib/auth/auth': 'export const auth = {};',
    '@/lib/auth/session': 'export const getUser = async () => ({ id: "owner" });',
    '@/lib/auth/componentAccounts': 'export const deleteAccountComponents = async () => {};',
    '@/lib/db': 'export const db = {};',
    '@/lib/searchApi': `export const searchApiBase = () => '${BASE}';`,
    '@/lib/apisAuth': `
        export const apisFetch = (...args) => globalThis.nativeSearchShareHarness.fetch(...args);
        export const apisFirstPartyFetch = apisFetch; `,
    '@/lib/tokens/visitor': 'export const visitorToken = () => "owner-proof";',
    '@/lib/search/storedFile': `
        export const downloadAllowance = async () => ({ headers: {} });
        export const resolveRetiredArtifact = async (url) => ({ url });
        export const readVersionFile = () => { throw new Error('legacy file read'); }; `,
    '@/lib/search/snapshot':
        'export const citeDownloadedVersion = async () => {}; export const pinDownload = async () => {};',
    '@/lib/search/versionPin':
        'export const pinVersionOnce = () => { throw new Error("legacy pin"); };',
    '@/lib/library/citableAddress':
        'export const citableAddressOf = () => { throw new Error("unexpected citation read"); };',
    '@/lib/events/track': 'export const track = async () => {};',
    '@/components/organisms/ComponentShare/ComponentShare':
        'export const ComponentShare = () => null;',
    '@/components/organisms/ShareData/ShareData': 'export const ShareData = () => null;',
    '@/components/organisms/Studio/Studio': 'export default () => null;',
    './datasetsFetch.ts':
        'export const datasetsFetch = (...args) => globalThis.nativeSearchShareHarness.fetch(...args);',
};

let out: string;
let read: Route;
let remove: Route;
let patch: Route;
let download: Route;
let csv: Route;
let page: (context: Context) => Promise<unknown>;

before(async () => {
    out = await mkdtemp(join(REPO, 'node_modules', '.native-search-'));
    const outfile = join(out, 'routes.mjs');

    await build({
        stdin: {
            contents: `
                export { GET as read, DELETE as remove, PATCH as patch } from '@/app/api/share/[id]/route';
                export { GET as download } from '@/app/s/[id]/download/route';
                export { GET as csv } from '@/app/s/[id]/data.csv/route';
                export { default as page } from '@/app/s/[id]/page';
            `,
            resolveDir: REPO,
        },
        bundle: true,
        absWorkingDir: REPO,
        platform: 'node',
        format: 'esm',
        packages: 'external',
        outfile,
        jsx: 'automatic',
        alias: { '@': './src' },
        plugins: [
            {
                name: 'stubs',
                setup(build) {
                    build.onResolve(
                        {
                            filter: /^(?:@\/|next\/|server-only$|\.\/datasetsFetch\.ts$|\.\.\/apisAuth\.ts$)/,
                        },
                        ({ path, importer }) => {
                            const specifier =
                                path === '../apisAuth.ts' && importer.endsWith('/apisShares.ts')
                                    ? '@/lib/apisAuth'
                                    : path;
                            return specifier in stubs
                                ? { path: specifier, namespace: 'stub' }
                                : undefined;
                        },
                    );
                    build.onLoad({ filter: /.*/, namespace: 'stub' }, ({ path }) => ({
                        contents: stubs[path],
                        loader: 'js',
                    }));
                },
            },
        ],
    });
    ({ read, remove, patch, download, csv, page } = await import(pathToFileURL(outfile).href));
});

after(async () => rm(out, { recursive: true, force: true }));

const context = { params: Promise.resolve({ id: ID }) };
const request = (path: string, init?: RequestInit) =>
    Object.assign(new Request(`https://site.test${path}`, init), {
        nextUrl: new URL(`https://site.test${path}`),
    });
const answerPage = (published: boolean) => ({
    ...COMPONENT_BASE,
    id: ID,
    kind: 'page',
    published,
    live: false,
    items: [],
    answer: {
        query: 'External debt',
        parts: [
            {
                part_index: 4,
                dataset: DATASET,
                question: null,
                version: VERSION,
                artifact_digest: `sha256:${SHA}`,
            },
        ],
    },
});
const reply = (published = true, status = 200) =>
    contractExempt(
        componentJson(
            {
                ...answerPage(published),
                ...(status === 200 && harness.withdrawn && { withdrawn: true }),
            },
            { status },
        ),
        'the pinned contract predates native answer pages',
    );

test('search shares read through their component ID after rollback and keep the exact saved part', async () => {
    delete process.env.V2_COMPONENTS_ENABLED;
    delete process.env.V2_COMPONENT_SHARE_WRITES_ENABLED;
    const calls: string[] = [];
    let published = true;
    harness.withdrawn = false;
    harness.fetch = async (input, init) => {
        calls.push(`${init?.method ?? 'GET'} ${new URL(String(input)).pathname}`);
        return reply(published);
    };

    const response = await read(request(`/api/share/${ID}`), context);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const share = await response.json();
    assert.deepEqual(
        [share.id, share.query, share.mode, share.identityVersion],
        [ID, 'External debt', 'snapshot', 2],
    );
    assert.deepEqual(
        share.refs.map(
            (part: {
                partIndex: number;
                specId: string;
                version: string;
                artifactDigest: string;
            }) => [part.partIndex, part.specId, part.version, part.artifactDigest],
        ),
        [[4, DATASET, VERSION, `sha256:${SHA}`]],
    );
    await assert.rejects(page(context), { message: `/data?share=${ID}` });
    const disabled = await remove(request(`/api/share/${ID}`, { method: 'DELETE' }), context);
    assert.equal(disabled.status, 404);
    assert.equal((await disabled.json()).code, 'not_found');
    published = false;
    assert.equal((await read(request(`/api/share/${ID}`), context)).status, 404);
    assert.deepEqual(calls, Array(3).fill(`GET ${PAGE}`));
});

test('native search downloads use the captured version, including the plain CSV alias', async () => {
    const calls: string[] = [];
    harness.withdrawn = false;
    harness.fetch = async (input) => {
        const { pathname, search } = new URL(String(input));
        calls.push(pathname + search);
        if (pathname === PAGE) return reply();
        if (pathname === FACTS)
            return Response.json(
                versionFacts({
                    id: VERSION,
                    dataset: DATASET,
                    files: {
                        csv: {
                            href: `${FACTS}/data?format=csv`,
                            sha256: SHA,
                            bytes: 42,
                            state: 'stored',
                        },
                        bundle: { href: `${FACTS}/data?format=bundle`, state: 'stored' },
                    },
                }),
            );
        assert.equal(pathname, `${FACTS}/data`);
        return new Response(null, {
            status: 302,
            headers: {
                Location: `https://storage.test/${search.endsWith('csv') ? 'result.csv' : 'result.zip'}`,
            },
        });
    };

    const bundle = await download(request(`/s/${ID}/download?part=4`), context);
    assert.equal(bundle.status, 302);
    assert.equal(bundle.headers.get('location'), 'https://storage.test/result.zip');

    const alias = await csv(request(`/s/${ID}/data.csv?part=4`), context);
    assert.equal(alias.status, 307);
    const target = alias.headers.get('location');
    assert.ok(target);
    const plain = await download(request(target), context);
    assert.equal(plain.status, 302);
    assert.equal(plain.headers.get('location'), 'https://storage.test/result.csv');
    assert.deepEqual(calls, [
        PAGE,
        FACTS,
        `${FACTS}/data?format=bundle`,
        PAGE,
        FACTS,
        `${FACTS}/data?format=csv`,
    ]);
});

test('taken-down search pages refuse both reads and downloads; removal uses the owner token and ETag', async (t) => {
    process.env.V2_COMPONENTS_ENABLED = 'true';
    t.after(() => {
        delete process.env.V2_COMPONENTS_ENABLED;
    });
    const calls: [string, string][] = [];
    harness.withdrawn = false;
    harness.fetch = async (input, init) => {
        const { pathname } = new URL(String(input));
        const method = init?.method ?? 'GET';
        calls.push([method, pathname]);
        assert.equal(pathname, PAGE);
        if (method === 'DELETE') {
            assert.equal(new Headers(init?.headers).get('if-match'), '"c0ffee"');
            assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer owner-proof');
            harness.withdrawn = true;
            return reply();
        }

        return harness.withdrawn ? problemReply(410, 'component_withdrawn') : reply();
    };

    const refused = await patch(
        request(`/api/share/${ID}`, {
            method: 'PATCH',
            body: JSON.stringify({ mode: 'snapshot' }),
        }),
        context,
    );
    assert.equal(refused.status, 400);
    assert.equal((await refused.json()).code, 'unsupported_kind');
    assert.equal(
        (await remove(request(`/api/share/${ID}`, { method: 'DELETE' }), context)).status,
        204,
    );
    assert.equal((await read(request(`/api/share/${ID}`), context)).status, 410);
    assert.equal((await download(request(`/s/${ID}/download`), context)).status, 410);
    assert.deepEqual(calls, [
        ['GET', PAGE],
        ['GET', PAGE],
        ['DELETE', PAGE],
        ['GET', PAGE],
        ['GET', PAGE],
    ]);
});

const OLD_SHARE = 'OldS1234';
const OLD_DATASET = `spec_${'a'.repeat(32)}`;
const OLD_VERSION = `cv_${'b'.repeat(32)}`;
const OLD_FACTS = `/v2/datasets/${OLD_DATASET}/versions/${OLD_VERSION}`;
const OLD_METADATA = `/internal/presentation/shares/${OLD_SHARE}`;
const OLD_PUBLIC = `/api/presentation/shares/${OLD_SHARE}`;
const oldContext = { params: Promise.resolve({ id: OLD_SHARE }) };
const oldMetadata = () => ({
    id: OLD_SHARE,
    title: 'Archived debt',
    kind: 'search',
    mode: 'snapshot',
    revision: 1,
    slots: [],
    created_at: '2026-12-17T00:00:00Z',
    payload: {
        query: 'External debt',
        parts: [1, 4].map((part_index) => ({
            part_index,
            spec_id: OLD_DATASET,
            variable_text: `Question ${part_index}`,
            content_version: OLD_VERSION,
            artifact_digest: `sha256:${SHA}`,
        })),
    },
});

test('historical search snapshots follow one exact mapping per pair and download its captured data', async (t) => {
    t.mock.method(globalThis, 'fetch', () => assert.fail('unexpected uninstrumented fetch'));
    const search = process.env.V2_SEARCH_ENABLED;
    const versions = process.env.V2_VERSIONS_ENABLED;
    process.env.V2_SEARCH_ENABLED = 'true';
    process.env.V2_VERSIONS_ENABLED = 'true';
    t.after(() => {
        if (search === undefined) delete process.env.V2_SEARCH_ENABLED;
        else process.env.V2_SEARCH_ENABLED = search;
        if (versions === undefined) delete process.env.V2_VERSIONS_ENABLED;
        else process.env.V2_VERSIONS_ENABLED = versions;
    });
    const calls: string[] = [];
    let mode = 'mapped';
    const fake = apisReplies(async (input, init) => {
        const { origin, pathname, search } = new URL(String(input));
        assert.equal(origin, BASE);
        assert.equal(init?.redirect, 'manual');
        calls.push(pathname + search);
        switch (pathname) {
            case OLD_PUBLIC:
                assert.equal(mode, 'rollback');
                return Response.json(oldMetadata());
            case OLD_METADATA:
                if (mode === 'withdrawn') return problemReply(410, 'version_withdrawn');
                if (mode === 'missing') return problemReply(404, 'not_found');
                return Response.json(oldMetadata());
            case OLD_FACTS:
                return mode === 'bad_redirect'
                    ? contractExempt(
                          new Response(null, { status: 302, headers: { Location: FACTS } }),
                          'only a 308 may resolve a historical version',
                      )
                    : new Response(null, {
                          status: 308,
                          headers: { Location: FACTS, 'Cache-Control': CACHE.short },
                      });
            case FACTS:
                return Response.json(
                    versionFacts({
                        id: mode === 'wrong_version' ? OLD_VERSION : VERSION,
                        dataset: DATASET,
                        files: {
                            csv: {
                                href: `${FACTS}/data?format=csv`,
                                sha256: SHA,
                                bytes: 42,
                                state: 'stored',
                            },
                        },
                    }),
                );
            case `${FACTS}/data`:
                assert.equal(search, '?format=csv');
                return new Response(null, {
                    status: 302,
                    headers: { Location: 'https://storage.test/archived.csv' },
                });
            default:
                assert.fail(`unexpected ${pathname}`);
        }
    });

    harness.fetch = (input, init) => apisCall(fake, input, init);

    const open = () => read(request(`/api/share/${OLD_SHARE}`), oldContext);
    const file = (path = `/s/${OLD_SHARE}/download?part=4`) => download(request(path), oldContext);
    const projected = await open();
    assert.equal(projected.status, 200);
    const shared = await projected.json();
    assert.equal(shared.canonicalSnapshot, true);
    assert.deepEqual(
        shared.refs.map(
            ({ partIndex, specId, version, artifactDigest }: Record<string, unknown>) => [
                partIndex,
                specId,
                version,
                artifactDigest,
            ],
        ),
        [
            [1, DATASET, VERSION, `sha256:${SHA}`],
            [4, DATASET, VERSION, `sha256:${SHA}`],
        ],
    );
    assert.deepEqual(calls.splice(0), [OLD_METADATA, OLD_FACTS, FACTS]);
    await assert.rejects(page(oldContext), { message: `/data?share=${OLD_SHARE}` });
    assert.deepEqual(calls.splice(0), [OLD_METADATA]);

    const alias = await csv(request(`/s/${OLD_SHARE}/data.csv?part=4`), oldContext);
    assert.equal(alias.status, 307);
    const target = alias.headers.get('location');
    assert.ok(target);
    const served = await file(target);
    assert.equal(served.status, 302);
    assert.equal(served.headers.get('location'), 'https://storage.test/archived.csv');
    assert.deepEqual(calls.splice(0), [OLD_METADATA, OLD_FACTS, FACTS, `${FACTS}/data?format=csv`]);

    mode = 'wrong_version';
    const unavailable = await open();
    assert.equal(unavailable.status, 200);
    assert.deepEqual(
        (await unavailable.json()).refs.map(
            ({ contentVersion }: Record<string, unknown>) => contentVersion,
        ),
        [null, null],
    );
    assert.deepEqual(calls.splice(0), [OLD_METADATA, OLD_FACTS, FACTS]);
    assert.equal((await file()).status, 404);
    assert.deepEqual(calls.splice(0), [OLD_METADATA, OLD_FACTS, FACTS]);

    mode = 'bad_redirect';
    assert.equal((await file()).status, 404);
    assert.deepEqual(calls.splice(0), [OLD_METADATA, OLD_FACTS]);

    mode = 'withdrawn';
    const gone = await open();
    assert.equal(gone.status, 410);
    assert.equal((await gone.json()).code, 'version_withdrawn');
    assert.equal((await file()).status, 410);
    assert.deepEqual(calls.splice(0), [OLD_METADATA, OLD_METADATA]);

    mode = 'missing';
    assert.equal((await open()).status, 404);
    assert.equal((await file()).status, 404);
    assert.deepEqual(calls.splice(0), [OLD_METADATA, OLD_METADATA]);

    mode = 'rollback';
    delete process.env.V2_VERSIONS_ENABLED;
    const original = await open();
    assert.equal(original.status, 200);
    assert.equal((await original.json()).refs[0].specId, OLD_DATASET);
    assert.deepEqual(calls.splice(0), [OLD_PUBLIC]);
});
