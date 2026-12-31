/**
 * The docs API reference (src/lib/docs/reference) from a small fixture of
 * dfo-apis's OpenAPI document, published as the site publishes it: a page
 * for every operation the site serves, the API group in the Reference tab's
 * sidebar, each page's props cut to its own operation, the Markdown twins,
 * the index, docs search, and the refusal of a `$ref` outside the document.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import type * as PageTree from 'fumadocs-core/page-tree';

import '../../test/serverModules.ts';

import { tabbedTree, tabListMarkdown, tabListOf } from '../layout/tabs.ts';
import { publicOpenApi, type OpenApiDocument } from '../../proxy/openapi.ts';
import {
    buildApiReference,
    indexTwin,
    movedOperation,
    operationAt,
    operationTwin,
    pageProps,
    referenceSlugs,
    withApiReference,
} from '../reference/reference.ts';

const { openDocsCorpus } = await import('@/lib/docs/source/source');
const { searchDocs } = await import('@/lib/docs/search/search');

const upstream = JSON.parse(
    readFileSync(new URL('./fixtures/openapi.json', import.meta.url), 'utf8'),
) as OpenApiDocument;
const document = publicOpenApi(upstream);
const reference = await buildApiReference(document, '/api/docs/playground');

// v1 pages with a clear successor, by surface.
const V1_OPERATIONS = {
    search: ['resolve', 'get-capabilities', 'get-json-schema'],
    datasets: ['get-definition', 'register', 'mint', 'get-operation', 'get-version-file'],
    graph: ['get-node', 'list-members', 'resolve'],
    presentation: ['create-component', 'read-component', 'revise-component'],
};

const METHODS = new Set(['get', 'put', 'post', 'patch', 'delete']);

// Every operation of the published document, as `METHOD path`.
const published = Object.entries(document.paths).flatMap(([path, item]) =>
    Object.keys(item as object)
        .filter((key) => METHODS.has(key))
        .map((method) => `${method.toUpperCase()} ${path}`),
);

const pageUrls = (nodes: PageTree.Node[]): string[] =>
    nodes.flatMap((node) =>
        node.type === 'page' ? [node.url] : node.type === 'folder' ? pageUrls(node.children) : [],
    );

const folderNamed = (nodes: PageTree.Node[], name: string): PageTree.Folder | undefined =>
    nodes.find((node): node is PageTree.Folder => node.type === 'folder' && node.name === name);

test('every operation the site publishes gets one page, at its surface and slug', () => {
    const pages = reference.source.getPages();
    const operations = pages.flatMap((page) => page.data.getOpenAPIPageProps().operations ?? []);

    assert.ok(published.length >= 5);
    assert.deepEqual(
        operations.map(({ method, path }) => `${method.toUpperCase()} ${path}`).sort(),
        [...published].sort(),
    );
    assert.equal(new Set(pages.map((page) => page.url)).size, published.length);
    assert.deepEqual(
        reference.operations.map(({ url }) => url).sort(),
        pages.map((page) => page.url).sort(),
    );

    // The operationId without its surface's prefix, with hyphens.
    assert.equal(operationAt(reference, ['datasets', 'get-dataset'])?.path, '/v2/datasets/{id}');
    assert.equal(
        operationAt(reference, ['answers', 'resolve-question'])?.path,
        '/v2/search/resolve',
    );
});

test('the Reference tab lists every operation under API, one folder per surface', () => {
    const corpusTree: PageTree.Root = {
        name: 'Docs',
        children: [
            {
                type: 'folder',
                $id: 'use',
                name: 'Use',
                children: [{ type: 'page', name: 'Studio', url: '/docs/use/studio' }],
            },
            {
                type: 'folder',
                $id: 'reference',
                name: 'Reference',
                children: [{ type: 'page', name: 'MCP', url: '/docs/reference/mcp' }],
            },
        ],
    };
    const tabs = [
        { title: 'Use the DFO', paths: ['use'] },
        { title: 'Reference', paths: ['reference'] },
    ];
    const operationUrls = reference.operations.map(({ url }) => url).sort();

    // With the corpus's reference folder, and with none.
    for (const tree of [corpusTree, { ...corpusTree, children: [corpusTree.children[0]!] }]) {
        const { tree: tabbed } = tabbedTree(withApiReference(tree, reference.folder), tabs, 'v1');
        const [use, referenceTab] = tabbed.children as PageTree.Folder[];
        const api =
            folderNamed(referenceTab!.children, 'API') ??
            folderNamed(folderNamed(referenceTab!.children, 'Reference')?.children ?? [], 'API');

        assert.ok(api, 'API group');
        assert.deepEqual(
            api.children.map((node) => node.name),
            ['Answers', 'Datasets', 'Versions'],
        );
        assert.deepEqual(pageUrls(api.children).sort(), operationUrls);
        assert.ok(!pageUrls(use!.children).some((url) => url.startsWith('/docs/reference/')));
    }

    // On the tab's landing list (the Reference folder's index page) the API
    // index and each surface carry a description: the index its own, a
    // surface its OpenAPI tag's.
    const landed: PageTree.Root = {
        ...corpusTree,
        children: corpusTree.children.map((node) =>
            node.$id === 'reference' && node.type === 'folder'
                ? { ...node, index: { type: 'page', name: 'Reference', url: '/docs/reference' } }
                : node,
        ),
    };
    const { tree: tabbed } = tabbedTree(withApiReference(landed, reference.folder), tabs, 'v1');
    const groups = tabListOf(tabbed, '/docs/reference');
    const listed = groups.map((group) => [
        group.name,
        group.pages.map((page) => [page.url, page.description]),
    ]);

    assert.deepEqual(listed, [
        [undefined, [['/docs/reference/mcp', undefined]]],
        [
            'API',
            [
                ['/docs/reference/api', "The HTTP API's operations by surface."],
                [
                    '/docs/reference/api/answers/resolve-question',
                    'Resolve a plain-language data question.',
                ],
                ['/docs/reference/api/datasets/get-dataset', 'Read dataset definitions.'],
                ['/docs/reference/api/versions/list-versions', 'Read dataset versions.'],
            ],
        ],
    ]);
    assert.match(
        tabListMarkdown(groups),
        /^- \[Answers\]\(\/docs\/reference\/api\/answers\/resolve-question\.md\): Resolve a plain-language data question\.$/m,
    );
});

test('a page carries only its own operation and the schemas it reaches, addressed to the site', () => {
    const page = reference.source.getPage(['datasets', 'get-dataset']);

    assert.ok(page);

    const bundled = pageProps(page, 'https://site.test').payload.bundled as OpenApiDocument;
    const item = bundled.paths['/v2/datasets/{id}'] as Record<string, unknown>;
    const schemas = Object.keys(bundled.components?.schemas ?? {});

    assert.deepEqual(Object.keys(bundled.paths), ['/v2/datasets/{id}']);
    assert.ok(item.get);
    assert.ok(Array.isArray(item.parameters));
    assert.equal(item.delete, undefined);
    assert.ok(schemas.includes('Definition') && schemas.includes('Problem'), String(schemas));
    assert.ok(!schemas.includes('ResolveRequest'), String(schemas));
    assert.equal(pageProps(page, 'https://site.test').payload.proxyUrl, '/api/docs/playground');
    assert.deepEqual(bundled.servers, [{ url: 'https://site.test' }]);
});

test('the twin names the method, path, parameters, body and every response', () => {
    const definition = operationAt(reference, ['datasets', 'get-dataset']);
    const resolve = operationAt(reference, ['answers', 'resolve-question']);

    assert.ok(definition && resolve);

    const twin = operationTwin(document, definition);

    assert.match(twin, /^# Get definition\n\n`GET \/v2\/datasets\/\{id\}`/);
    assert.match(twin, /^\| `id` \| path \| yes \| `string` \| The dataset's id\. \|$/m);
    assert.match(twin, /^- `404`: No such resource\. `application\/problem\+json`: `Problem`$/m);

    const resolveTwin = operationTwin(document, resolve);

    assert.match(resolveTwin, /^- `application\/json`: `ResolveRequest` \(required\)$/m);
    assert.match(resolveTwin, /^- `429`: Too many requests/m);
    // Prose names the published path, as /openapi.json does.
    assert.ok(resolveTwin.includes('`POST /v2/search/resolve` streams'));
});

test('a title is the summary, else the path item summary, else the method and path', async () => {
    const edited = structuredClone(document);
    type Item = Record<string, unknown> & {
        get?: Record<string, unknown>;
        delete?: Record<string, unknown>;
    };
    const paths = edited.paths as Record<string, Item>;

    paths['/v2/datasets/{id}']!.get!.summary = 'Read a definition';
    delete paths['/v2/datasets/{id}']!.delete!.summary;
    delete paths['/v2/datasets/{id}/versions']!.get!.summary;
    paths['/v2/datasets/{id}/versions']!.summary = 'Versions';

    const titled = await buildApiReference(edited, '/api/docs/playground');
    const titleAt = (...slugs: string[]) => operationAt(titled, slugs)?.title;
    const sidebar = (nodes: PageTree.Node[]): string[] =>
        nodes.flatMap((node) =>
            node.type === 'page'
                ? [String(node.name)]
                : node.type === 'folder'
                  ? sidebar(node.children)
                  : [],
        );

    assert.equal(titleAt('datasets', 'get-dataset'), 'Read a definition');
    assert.equal(titleAt('datasets', 'delete-dataset'), 'DELETE /v2/datasets/{id}');
    assert.equal(titleAt('versions', 'list-versions'), 'Versions');
    assert.deepEqual(
        sidebar(titled.folder.children).sort(),
        titled.operations.map(({ title }) => title).sort(),
    );
});

test('a $ref outside the document is refused before anything reads it', async (t) => {
    const fetched: string[] = [];

    t.mock.method(globalThis, 'fetch', async (input: string | URL | Request) => {
        fetched.push(String(input));

        return new Response('{}');
    });

    for (const ref of [
        'https://apis.test/schemas.json#/Definition',
        './schemas.json',
        '/etc/hosts',
    ]) {
        const outside = structuredClone(document);
        const schemas = outside.components?.schemas as Record<string, unknown>;

        schemas.Definition = { $ref: ref };

        await assert.rejects(buildApiReference(outside, '/api/docs/playground'), (error: Error) =>
            error.message.endsWith(ref),
        );
    }

    assert.deepEqual(fetched, []);
});

test("a v1 operation's page moves to a page of the /v2 contract", async () => {
    const contract = await buildApiReference(
        publicOpenApi(
            JSON.parse(
                readFileSync(
                    new URL(
                        '../../search/v2/test/fixtures/runtime-openapi.strict.json',
                        import.meta.url,
                    ),
                    'utf8',
                ),
            ) as OpenApiDocument,
        ),
        '/api/docs/playground',
    );
    const urls = new Set(contract.operations.map(({ url }) => url));

    for (const [surface, operations] of Object.entries(V1_OPERATIONS)) {
        for (const operation of operations) {
            const moved = movedOperation([surface, operation]);

            assert.ok(moved && urls.has(moved), `${surface}/${operation}: ${moved}`);
        }
    }

    assert.equal(movedOperation(['datasets', 'no-such']), undefined);
    assert.equal(movedOperation(['constructor']), undefined);
});

test('the index lists every surface with its operations, and has a twin', () => {
    assert.deepEqual(referenceSlugs(['reference', 'api']), []);
    assert.deepEqual(referenceSlugs(['reference', 'api', 'answers', 'resolve-question']), [
        'answers',
        'resolve-question',
    ]);
    assert.equal(referenceSlugs(['reference', 'mcp']), undefined);
    assert.deepEqual(
        reference.surfaces.map(({ name, operations }) => [name, operations.length]),
        [
            ['Answers', 1],
            ['Datasets', 2],
            ['Versions', 2],
        ],
    );
    assert.equal(reference.folder.index?.url, '/docs/reference/api');

    const twin = indexTwin(reference);

    assert.match(twin, /^# API reference\n/);
    assert.match(
        twin,
        /^## Datasets\n\n- \[Get definition\]\(https:\/\/[^/]+\/docs\/reference\/api\/datasets\/get-dataset\.md\): `GET \/v2\/datasets\/\{id\}`$/m,
    );
});

test('docs search finds an operation by its summary, path or description', async () => {
    const corpus = await openDocsCorpus(new URL('./fixtures/corpus', import.meta.url).pathname);

    for (const query of ['Get definition', 'versions', 'streams']) {
        const results = await searchDocs(corpus, query, 5, reference.operations);
        const found = results.find(({ url }) => url.startsWith('/docs/reference/api/'));

        assert.ok(found, query);
        assert.equal(found.twin, `${found.url.split('#')[0]}.md`);
        assert.equal(found.section, 'Reference');
    }

    const without = await searchDocs(corpus, 'Get definition', 5);

    assert.ok(!without.some(({ url }) => url.startsWith('/docs/reference/api/')));
});
