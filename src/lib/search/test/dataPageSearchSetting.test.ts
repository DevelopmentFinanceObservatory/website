/** Which /data URLs the page serves under each switch, with data reads and
 *  the rendered container stubbed. */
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
    'next/navigation': 'export function notFound() { throw new Error("notFound"); }',
    '@/components/organisms/DataSearch/DataSearchV2':
        'export default function DataSearchV2() { return null; }',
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
                        { filter: /^(?:@\/|next\/navigation$|server-only$)/ },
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

// Whether the page serves the URL, or answers 404.
const serves = (params: Record<string, string> = {}) =>
    container(params).then(
        ({ name }) => name === 'DataSearchV2',
        (error: Error) => {
            assert.equal(error.message, 'notFound');
            return false;
        },
    );

test('with version reads enabled, v2 search restores edited links and opens old shares and versions', async () => {
    set('V2_VERSIONS_ENABLED', 'true');

    const pages: Record<string, boolean[]> = {};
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

            pages[key] = [...(pages[key] ?? []), await serves(params)];
        }
    }

    assert.deepEqual(pages, {
        '{"share":"v1share"}': [false, true],
        '{"share":"v2share"}': [true, true],
        '{"share":"gone"}': [false, true],
        '{"spec":"spec_0123","v":"cv_0123"}': [false, true],
        '{"spec":"spec_0123","v":"cv_0123","iv":"2"}': [true, true],
        '{"q":"ODA to Kenya","s":"encoded"}': [false, true],
        '{"s":""}': [false, true],
        '{"q":"ODA to Kenya"}': [false, true],
    });
});

test('with version reads off, search and saved links answer 404', async () => {
    set('V2_VERSIONS_ENABLED', 'false');
    set('V2_SEARCH_ENABLED', 'true');

    const links: Record<string, string>[] = [
        { share: 'v1share' },
        { share: 'v2share' },
        { spec: 'spec_0123', v: 'cv_0123' },
        { spec: 'spec_0123', v: 'cv_0123', iv: '2' },
        { q: 'ODA to Kenya' },
    ];
    for (const params of links) {
        assert.equal(await serves(params), false, JSON.stringify(params));
    }
});

test('v2 links use a fresh server page on Start New only while Search is off', async () => {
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

    set('V2_SEARCH_ENABLED', 'true');
    for (const link of links) {
        const saved = await container(link);
        assert.equal(saved.name, 'DataSearchV2');
        assert.equal(saved.props.startNewOnServer, undefined);
    }
});
