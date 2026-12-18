/**
 * The /data page (src/app/(site)/data/page.tsx) renders DataSearch with
 * V2_SEARCH_ENABLED off and DataSearchV2 with it on, each with the same
 * props, and DataSearch for the links only DataSearch opens. The page is
 * bundled with its data reads and both containers stubbed, and its JSX
 * built as plain objects.
 */
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { after, afterEach, before, test } from 'node:test';

import { build } from 'esbuild';

const REPO = join(import.meta.dirname, '../../../..');

const STUBS: Record<string, string> = {
    '@/components/organisms/DataSearch/DataSearch':
        'export default function DataSearch() { return null; }',
    '@/components/organisms/DataSearch/DataSearchV2':
        'export default function DataSearchV2() { return null; }',
    '@/lib/auth/session': 'export const getSession = async () => null;',
    '@/lib/crawl': 'export const dataPageMetadata = () => ({});',
    '@/lib/search/catalogueLoader': 'export const loadSearchCatalogue = async () => null;',
    '@/lib/search/studioRoute': 'export const visitorIsGuest = async () => true;',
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
                    stubBuild.onResolve({ filter: /^@\// }, ({ path }) =>
                        path in STUBS ? { path, namespace: 'stub' } : undefined,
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
};

const set = (name: string, value: string | undefined) => {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
};

afterEach(() => {
    set('V2_SEARCH_ENABLED', saved.search);
    set('V2_VERSIONS_ENABLED', saved.versions);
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

test('with V2_SEARCH_ENABLED on, a share, a version link or an edited permalink opens DataSearch', async () => {
    set('V2_VERSIONS_ENABLED', 'true');
    set('V2_SEARCH_ENABLED', 'true');

    const links: Record<string, string>[] = [
        { share: 'abc123' },
        { spec: 'spec_0123', v: 'cv_0123' },
        { q: 'ODA to Kenya', s: 'encoded' },
    ];

    for (const params of links) {
        assert.equal((await container(params)).name, 'DataSearch', JSON.stringify(params));
    }

    assert.equal((await container({ q: 'ODA to Kenya' })).name, 'DataSearchV2');
});
