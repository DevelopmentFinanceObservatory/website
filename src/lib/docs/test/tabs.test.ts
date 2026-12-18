/**
 * The docs area tabs (layout/tabs.ts): which tab a page belongs to, and the
 * page tree each tab shows, over the fixture corpus's root meta.json.
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';

import type * as PageTree from 'fumadocs-core/page-tree';

import '../../test/serverModules.ts';

const { docsTwin, openDocsCorpus } = await import('@/lib/docs/source/source');
const { docsPathOf, tabbedTree, tabIndexOf, tabListOf } = await import('@/lib/docs/layout/tabs');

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

test('a page belongs to the tab whose entry is its longest prefix, the home to the first tab', () => {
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
        ['', 0],
        ['tools', -1],
    ] as const) {
        assert.equal(tabIndexOf(pagePath, tabs), tab, pagePath);
    }

    assert.equal(tabIndexOf('', []), -1);
    // A first tab with no paths is hidden, so the home belongs to no tab.
    assert.equal(tabIndexOf('', [{ paths: [] }, { paths: ['data'] }]), -1);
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

test('each tab with pages is a root folder of the tree, and every page sits in one', () => {
    const { tree: tabbed, tabs } = tabbedTree(tree, corpus.tabs, corpus.version);

    // The first tab holds the home and links to it.
    assert.deepEqual(
        tabs.map((tab) => [tab.title, tab.url]),
        [
            ['Get started', '/docs'],
            ['Data', '/docs/data'],
            ['Build', '/docs/build'],
            ['Reference', '/docs/reference'],
            ['Technical blog', '/docs/tech-blog'],
        ],
    );
    assert.equal(tabbed.$id, `docs:${corpus.version}`);
    assert.deepEqual(
        tabbed.children.map((node) => node.type === 'folder' && node.root && node.name),
        ['Get started', 'Data', 'Build', 'Reference', 'Technical blog'],
    );
    assert.deepEqual(urlsOf((tabbed.children[0] as PageTree.Folder).children).slice(0, 1), [
        '/docs',
    ]);

    const inTabs = tabbed.children.flatMap((root) =>
        root.type === 'folder' ? urlsOf(root.children) : [],
    );
    // The external link to pydeflate's own docs sits in Build with its folder.
    const docsPages = urlsOf(tree.children);

    assert.deepEqual([...inTabs].sort(), [...docsPages].sort());
    assert.equal(new Set(inTabs).size, inTabs.length);
});

test("a page of one tab inside another tab's folder moves up to that folder's place", () => {
    const { tree: tabbed } = tabbedTree(tree, corpus.tabs, corpus.version);
    const [start, , build] = tabbed.children as PageTree.Folder[];
    const label = (node: PageTree.Node) =>
        node.type === 'folder' ? `${String(node.name)}/` : String(node.name);

    // build/share sits where the Build folder sits in the corpus order.
    // The folder of the tab's first path holds the tab's pages, opens on the
    // home, and stays open.
    assert.deepEqual(start!.children.map(label), ['Get started/', 'Share live data or a snapshot']);
    const landing = start!.children[0] as PageTree.Folder;
    assert.equal(landing.index?.url, '/docs');
    assert.deepEqual([landing.defaultOpen, landing.collapsible], [true, false]);
    assert.deepEqual(landing.children.map(label), [
        'Connect an assistant',
        'What a skill is',
        'Add DFO skills to your assistant',
        'Use the website',
        'SDK quickstart',
        'Get data',
    ]);
    assert.deepEqual(build!.children.map(label), ['Build/', 'Python packages/']);
    assert.deepEqual((build!.children[0] as PageTree.Folder).children.map(label), [
        'Embed a chart',
        'Use a download in your code',
        'Keys for the API',
        'API/',
        'Keys and limits',
    ]);
});

test("a tab-index page lists its tab's groups and pages from the sidebar tree, without itself", () => {
    const { tree: tabbed } = tabbedTree(tree, corpus.tabs, corpus.version);
    const listed = (url: string) =>
        tabListOf(tabbed, url).map((group) => [
            group.name === undefined ? null : String(group.name),
            group.pages.map((page) => [page.url, page.description]),
        ]);

    assert.deepEqual(listed('/docs/data'), [
        [
            'Sources and coverage',
            [
                [
                    '/docs/data/where-the-numbers-come-from',
                    "How a publisher's release becomes a figure in the DFO.",
                ],
            ],
        ],
        [
            'How answers are made',
            [
                ['/docs/data/how-the-dfo-answers', 'How the DFO turns a question into numbers.'],
                [
                    '/docs/data/when-it-cannot-answer',
                    'What the DFO returns when no data fits the question.',
                ],
            ],
        ],
        ['Cite and reuse', [['/docs/data/cite', 'How to cite a figure.']]],
    ]);
    const links = (url: string) =>
        tabListOf(tabbed, url).map((group) => [
            group.name === undefined ? null : String(group.name),
            group.pages.map((page) => `${String(page.name)} ${page.url}`),
        ]);

    // Pages in no named group, the one after the API folder included, form one
    // group with no heading at the top. A folder further down with no index
    // reads as one link under its name, to its first page.
    assert.deepEqual(links('/docs/build'), [
        [
            null,
            [
                'Embed a chart /docs/build/embed',
                'Use a download in your code /docs/build/use-a-download-in-code',
                'Keys for the API /docs/build/api-keys',
                'Keys and limits /docs/build/keys-and-limits',
            ],
        ],
        ['API', ['Quickstart /docs/api/quickstart', 'Conventions /docs/api/conventions']],
        [
            'Python packages',
            ['ODA /docs/tools/oda-reader', 'pydeflate https://jm-rivera.github.io/pydeflate/'],
        ],
    ]);
    assert.deepEqual(links('/docs/reference'), [
        [null, ['The MCP server /docs/reference/mcp']],
        [
            'Skills',
            [
                'What a skill is /docs/skills/what-a-skill-is',
                'Use a skill in your agent /docs/skills/use-in-your-agent',
                'All skills /docs/skills/oda-measures',
            ],
        ],
    ]);
    assert.equal(tabListOf(tabbed, '/docs/reference')[1]?.pages[2]?.description, undefined);
    assert.deepEqual(tabListOf(tabbed, '/docs/nowhere'), []);
});

test("a tab-index page's twin lists its tab's pages as links to their twins", () => {
    const { tree: tabbed } = tabbedTree(tree, corpus.tabs, corpus.version);
    const data = corpus.source.getPage(['data'])!;

    assert.equal(
        docsTwin(data, tabbed),
        [
            '# Data',
            '',
            "These pages say where the DFO's numbers come from and how to reuse them.",
            '',
            '## Sources and coverage',
            '',
            "- [Where the numbers come from](/docs/data/where-the-numbers-come-from.md): How a publisher's release becomes a figure in the DFO.",
            '',
            '## How answers are made',
            '',
            '- [How the DFO answers a question](/docs/data/how-the-dfo-answers.md): How the DFO turns a question into numbers.',
            '- [When the DFO cannot answer](/docs/data/when-it-cannot-answer.md): What the DFO returns when no data fits the question.',
            '',
            '## Cite and reuse',
            '',
            '- [Cite the DFO](/docs/data/cite.md): How to cite a figure.',
            '',
        ].join('\n'),
    );
    // Without the tree, the twin is the body alone.
    assert.ok(!docsTwin(data).includes('## '));
});

test('a tab with no paths is hidden, and with the first one hidden the home sits in no tab', () => {
    const [first, ...rest] = corpus.tabs!;
    const blog = rest.pop()!;
    const { tree: tabbed, tabs } = tabbedTree(
        tree,
        [{ ...first!, paths: [] }, ...rest, { ...blog, paths: [] }],
        'v1',
    );

    assert.deepEqual(
        tabs.map((tab) => tab.title),
        ['Data', 'Build', 'Reference'],
    );
    assert.ok(!urlsOf(tabbed.children).includes('/docs'));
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
