/** The /data page's choice of search or read-only link viewer, with
 *  data reads and the rendered containers stubbed. */
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { after, afterEach, before, test } from 'node:test';

import { build } from 'esbuild';

const REPO = join(import.meta.dirname, '../../../..');

const STUBS: Record<string, string> = {
    'server-only': '',
    'next/headers': 'export const headers = async () => new Headers();',
    'next/navigation': 'export function notFound() { throw new Error("notFound"); }',
    '@/lib/search/legacySearchComposition':
        'export const legacySearch = { loadEditor: async () => function DataSearch() { return null; } };',
    '@/components/organisms/DataSearch/LegacySearchLink':
        'export default function LegacySearchLink() { return null; }',
    '@/components/organisms/DataSearch/DataSearchV2':
        'export default function DataSearchV2() { return null; }',
    '@/components/organisms/DataSearch/GraphInfo':
        'export function GraphInfoProvider() { return null; }',
    '@/lib/auth/session': 'export const getSession = async () => null;',
    '@/lib/crawl': 'export const dataPageMetadata = () => ({});',
    '@/lib/search/catalogueLoader': 'export const loadSearchCatalogue = async () => null;',
    '@/lib/search/studioRoute': 'export const visitorIsGuest = async () => true;',
    // A share's stored format: `v1share` was made on the v1 page, `v2share`
    // on the v2 page, and any other id reads as no share.
    '@/lib/search/storedSearchShare':
        "export const getSearchShare = async (id) => id === 'v2share' ? { identityVersion: 2 } : id === 'v1share' ? {} : null;",
};

type Element = { type: unknown; props: { children?: Element } & Record<string, unknown> };

let out: string;
let DataPage: (props: { searchParams: Promise<Record<string, string>> }) => Promise<Element>;

before(async () => {
    out = await mkdtemp(join(tmpdir(), 'data-page-'));

    const file = join(out, 'page.mjs');

    await build({
        entryPoints: [join(REPO, 'src/app/(site)/data/page.tsx')],
        absWorkingDir: REPO,
        bundle: true,
        platform: 'node',
        format: 'esm',
        outfile: file,
        jsx: 'transform',
        jsxFactory: '__h',
        banner: {
            js: 'const __h = (type, props, ...children) => ({ type, props: { ...props, ...(children.length > 0 && { children: children.length === 1 ? children[0] : children }) } });',
        },
        alias: { '@': './src' },
        plugins: [
            {
                name: 'stubs',
                setup(stubBuild) {
                    stubBuild.onResolve(
                        { filter: /^(?:@\/|next\/(?:headers|navigation)$|server-only$)/ },
                        ({ path }) => (path in STUBS ? { path, namespace: 'stub' } : undefined),
                    );
                    stubBuild.onLoad({ filter: /.*/, namespace: 'stub' }, ({ path }) => ({
                        contents: STUBS[path],
                        loader: 'js',
                    }));
                },
            },
        ],
        logLevel: 'error',
    });

    ({ default: DataPage } = await import(pathToFileURL(file).href));
});

after(async () => {
    await rm(out, { recursive: true, force: true });
});

const saved = {
    search: process.env.V2_SEARCH_ENABLED,
    versions: process.env.V2_VERSIONS_ENABLED,
    graph: process.env.V2_GRAPH_ENABLED,
    components: process.env.V2_COMPONENTS_ENABLED,
    visitorTokens: process.env.V2_VISITOR_TOKENS_ENABLED,
};

const set = (name: string, value: string | undefined) => {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
};

afterEach(() => {
    set('V2_SEARCH_ENABLED', saved.search);
    set('V2_VERSIONS_ENABLED', saved.versions);
    set('V2_GRAPH_ENABLED', saved.graph);
    set('V2_COMPONENTS_ENABLED', saved.components);
    set('V2_VISITOR_TOKENS_ENABLED', saved.visitorTokens);
});

const container = async (params: Record<string, string> = {}) => {
    const main = await DataPage({ searchParams: Promise.resolve(params) });
    const child = main.props.children!;

    return { name: (child.type as { name: string }).name, props: child.props };
};

test('the data page renders DataSearch with V2_SEARCH_ENABLED off and DataSearchV2 with it on', async () => {
    set('V2_VERSIONS_ENABLED', 'true');
    set('V2_SEARCH_ENABLED', undefined);
    const off = await container();

    set('V2_SEARCH_ENABLED', 'true');
    const on = await container();

    assert.equal(off.name, 'DataSearch');
    assert.equal(on.name, 'DataSearchV2');
    assert.deepEqual(on.props, off.props);
});

test('with version reads enabled, v2 search restores edited links and opens old shares and versions', async () => {
    set('V2_VERSIONS_ENABLED', 'true');

    const pages: Record<string, string[]> = {};
    const links: Record<string, string>[] = [
        { share: 'v1share' },
        { share: 'v2share' },
        { share: 'gone' },
        { spec: 'spec_0123', v: 'cv_0123' },
        { spec: 'spec_0123', v: 'cv_0123', iv: '2' },
        { q: 'ODA to Kenya', s: 'encoded' },
        { s: '' },
        { q: 'ODA to Kenya' },
    ];

    for (const search of [undefined, 'true']) {
        set('V2_SEARCH_ENABLED', search);

        for (const params of links) {
            const key = JSON.stringify(params);

            const page = await container(params);
            pages[key] = [...(pages[key] ?? []), page.name];
        }
    }

    assert.deepEqual(pages, {
        '{"share":"v1share"}': ['DataSearch', 'DataSearchV2'],
        '{"share":"v2share"}': ['DataSearchV2', 'DataSearchV2'],
        '{"share":"gone"}': ['DataSearch', 'DataSearchV2'],
        '{"spec":"spec_0123","v":"cv_0123"}': ['DataSearch', 'DataSearchV2'],
        '{"spec":"spec_0123","v":"cv_0123","iv":"2"}': ['DataSearchV2', 'DataSearchV2'],
        '{"q":"ODA to Kenya","s":"encoded"}': ['DataSearch', 'DataSearchV2'],
        '{"s":""}': ['DataSearch', 'DataSearchV2'],
        '{"q":"ODA to Kenya"}': ['DataSearch', 'DataSearchV2'],
    });
});

test('rolling back version reads also rolls back search and old links to the v1 editor', async () => {
    set('V2_VERSIONS_ENABLED', 'false');
    set('V2_SEARCH_ENABLED', 'true');

    const links: Record<string, string>[] = [
        { share: 'v1share' },
        { spec: 'spec_0123', v: 'cv_0123' },
    ];
    for (const params of links) {
        assert.equal((await container(params)).name, 'DataSearch');
    }
});

test('the Graph switch wraps the selected search page with the v2 picker reader', async () => {
    set('V2_GRAPH_ENABLED', 'true');
    set('V2_SEARCH_ENABLED', 'true');
    set('V2_VERSIONS_ENABLED', 'true');
    const page = await container();

    assert.equal(page.name, 'GraphInfoProvider');
    assert.equal(page.props.v2, true);
    assert.equal((page.props.children!.type as { name: string }).name, 'DataSearchV2');
});

test('only the Get Data page that prestarts a turn waits for guest verification', async () => {
    set('V2_VERSIONS_ENABLED', 'true');
    set('V2_COMPONENTS_ENABLED', 'true');
    set('V2_VISITOR_TOKENS_ENABLED', 'true');
    set('V2_SEARCH_ENABLED', undefined);
    assert.equal((await container()).props.guestVerificationRequired, true);

    set('V2_SEARCH_ENABLED', 'true');
    assert.equal((await container()).props.guestVerificationRequired, undefined);
});

test('v2 links use a fresh server page on Start New only while Search is rolled back', async () => {
    set('V2_VERSIONS_ENABLED', 'true');
    const links: Record<string, string>[] = [
        { share: 'v2share' },
        { spec: 'spec_0123', v: 'cv_0123', iv: '2' },
    ];

    set('V2_SEARCH_ENABLED', 'false');
    for (const link of links) {
        const saved = await container(link);
        assert.equal(saved.name, 'DataSearchV2');
        assert.equal(saved.props.startNewOnServer, true);
    }
    assert.equal((await container()).name, 'DataSearch');

    set('V2_SEARCH_ENABLED', 'true');
    for (const link of links) {
        const saved = await container(link);
        assert.equal(saved.name, 'DataSearchV2');
        assert.equal(saved.props.startNewOnServer, undefined);
    }
});
