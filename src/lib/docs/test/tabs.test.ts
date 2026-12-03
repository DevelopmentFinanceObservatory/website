/**
 * The docs area tabs (layout/tabs.ts): which tab a page belongs to, and the
 * page tree each tab shows, over the fixture corpus's root meta.json.
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';

import type * as PageTree from 'fumadocs-core/page-tree';

import '../../test/serverModules.ts';

const { openDocsCorpus } = await import('@/lib/docs/source/source');
const { docsPathOf, tabbedTree, tabIndexOf } = await import('@/lib/docs/layout/tabs');

const corpus = await openDocsCorpus(path.join(import.meta.dirname, 'fixtures/corpus'));
const tree = corpus.source.getPageTree();

/** Every page URL under `nodes`, folder index pages included. */
const urlsOf = (nodes: PageTree.Node[]): string[] =>
    nodes.flatMap((node) => {
        if (node.type === 'page') {
            return [node.url];
        }

        if (node.type === 'folder') {
            return [...(node.index ? [node.index.url] : []), ...urlsOf(node.children)];
        }

        return [];
    });

test('a page belongs to the tab whose entry is its longest prefix, on segment boundaries', () => {
    const tabs = [{ paths: ['build/share', 'mcp'] }, { paths: ['data'] }, { paths: ['build'] }];

    for (const [pagePath, tab] of [
        ['build/share', 0],
        ['build/share/more', 0],
        ['build/embed', 2],
        ['build', 2],
        ['build/shared', 2],
        ['buildings', -1],
        ['data/where-the-numbers-come-from', 1],
        ['mcp', 0],
        ['', -1],
        ['tools', -1],
    ] as const) {
        assert.equal(tabIndexOf(pagePath, tabs), tab, pagePath);
    }
});

test('a page path is its URL under /docs', () => {
    assert.deepEqual(
        [
            '/docs',
            '/docs/',
            '/docs/build/share',
            '/docs/a#b',
            '/docsy',
            'https://example.org/x',
        ].map(docsPathOf),
        ['', '', 'build/share', 'a', null, null],
    );
});

test('each tab with pages is a root folder of the tree, and every page but the home sits in one', () => {
    const { tree: tabbed, tabs } = tabbedTree(tree, corpus.tabs, corpus.version);

    // Reference and Technical blog hold no page, so neither shows.
    assert.deepEqual(
        tabs.map((tab) => [tab.title, tab.url]),
        [
            ['Use the DFO', '/docs/use/find-a-figure'],
            ['Data', '/docs/data/where-the-numbers-come-from'],
            ['Build with the DFO', '/docs/build/embed'],
        ],
    );
    assert.equal(tabbed.$id, `docs:${corpus.version}`);
    assert.deepEqual(
        tabbed.children.map((node) => node.type === 'folder' && node.root && node.name),
        ['Use the DFO', 'Data', 'Build with the DFO'],
    );

    const inTabs = tabbed.children.flatMap((root) =>
        root.type === 'folder' ? urlsOf(root.children) : [],
    );
    // The external link to pydeflate's own docs sits in Build with its folder.
    const docsPages = urlsOf(tree.children).filter((url) => url !== '/docs');

    assert.deepEqual([...inTabs].sort(), [...docsPages].sort());
    assert.equal(new Set(inTabs).size, inTabs.length);
});

test("a page of one tab inside another tab's folder moves up to that folder's place", () => {
    const { tree: tabbed } = tabbedTree(tree, corpus.tabs, corpus.version);
    const [use, , build] = tabbed.children as PageTree.Folder[];
    const label = (node: PageTree.Node) =>
        node.type === 'folder' ? `${String(node.name)}/` : String(node.name);

    // build/share sits where the Build folder sits in the corpus order.
    assert.deepEqual(use!.children.map(label), [
        'Use the DFO/',
        'AI assistants (MCP)/',
        'Get started/',
        'Share live data or a snapshot',
        'Skills/',
    ]);
    assert.deepEqual(build!.children.map(label), ['Build with the DFO/', 'Python packages/']);
    assert.deepEqual((build!.children[0] as PageTree.Folder).children.map(label), [
        'Embed a chart',
        'Use data in code',
        'Keys for the API',
        'SDK quickstart',
        'Keys and limits',
        'API/',
    ]);
});

test('with no tabs list the tree is the corpus tree and there is no tab row', () => {
    for (const tabs of [undefined, []]) {
        const result = tabbedTree(tree, tabs, 'v1');

        assert.deepEqual(result.tabs, []);
        assert.equal(result.tree.$id, 'docs:v1');
        assert.equal(result.tree.children, tree.children);
    }
});

const page = (url: string): PageTree.Item => ({ type: 'page', name: url, url });
const separator = (name: string): PageTree.Separator => ({ type: 'separator', name });
const folder = (
    $id: string,
    children: PageTree.Node[],
    index?: PageTree.Item,
): PageTree.Folder => ({ type: 'folder', $id, name: $id, index, children });

/** A tree as one string per top-level node: `---Label`, a URL, or `id[…]`
 *  with the folder's index first. */
const shape = (nodes: PageTree.Node[]): string[] =>
    nodes.map((node) => {
        if (node.type === 'separator') {
            return `---${String(node.name)}`;
        }

        if (node.type === 'page') {
            return node.url;
        }

        return `${node.$id}[${[node.index?.url, ...shape(node.children)].filter(Boolean).join(' ')}]`;
    });

test('a separator goes to the tab of the page after it, a folder index to its own tab', () => {
    const tabs = [
        { title: 'A', paths: ['a', 'g'] },
        { title: 'B', paths: ['b', 'g/home'] },
    ];
    const root: PageTree.Root = {
        name: 'Docs',
        children: [
            separator('S1'),
            folder('a', [page('/docs/a/one'), page('/docs/b/lifted')]),
            separator('S2'),
            page('/docs/b/two'),
            folder('g', [page('/docs/g/other')], page('/docs/g/home')),
        ],
    };
    const { tree: tabbed } = tabbedTree(root, tabs, 'v1');
    const [a, b] = tabbed.children.map((node) => shape((node as PageTree.Folder).children));

    assert.deepEqual(a, ['---S1', 'a[/docs/a/one]', 'g[/docs/g/other]']);
    assert.deepEqual(b, ['/docs/b/lifted', '---S2', '/docs/b/two', '/docs/g/home']);
});
