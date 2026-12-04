/**
 * The docs source over the fixture corpus (fixtures/corpus, in the layout of
 * the docs corpus contract): pages, the nav-derived breadcrumb and title,
 * redirects and Markdown twins.
 */
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import '../../test/serverModules.ts';

const { docsTwin, navUrl, openDocsCorpus } = await import('@/lib/docs/source/source');
const { rewriteTwinLinks, twinHref } = await import('@/lib/docs/source/twin');

const FIXTURE = path.join(import.meta.dirname, 'fixtures/corpus');

const corpus = await openDocsCorpus(FIXTURE);

const page = (url: string) => {
    const found = corpus.source.getPage(url.split('/').slice(2));

    assert.ok(found, url);

    return found;
};

test('every .md file in the corpus is a page', () => {
    const files = readdirSync(FIXTURE, { recursive: true, encoding: 'utf8' }).filter((file) =>
        file.endsWith('.md'),
    );

    assert.equal(corpus.source.getPages().length, files.length);
    assert.equal(corpus.version, '20261203T090000Z-4c73448');
});

test('the breadcrumb walks the nav folders above a page', () => {
    for (const [url, trail] of [
        ['/docs', []],
        [
            '/docs/build/share',
            [
                { title: 'Docs', href: '/docs' },
                { title: 'Build', href: '/docs/build' },
            ],
        ],
        // A folder's own index page stops at the folder.
        [
            '/docs/tools/oda-reader',
            [{ title: 'Docs', href: '/docs' }, { title: 'Python packages' }, { title: 'ODA' }],
        ],
        [
            '/docs/tools/oda-reader/getting-started',
            [
                { title: 'Docs', href: '/docs' },
                { title: 'Python packages' },
                { title: 'ODA' },
                { title: 'ODA reader', href: '/docs/tools/oda-reader' },
            ],
        ],
        // An external package sits in the nav as its link out.
        ['/docs/tools/pydeflate', [{ title: 'Docs', href: '/docs' }, { title: 'Python packages' }]],
    ] as const) {
        assert.deepEqual(corpus.trailOf(page(url)), trail, url);
    }
});

test('an external page is current in the nav at its own docs', () => {
    assert.equal(navUrl(page('/docs/tools/pydeflate')), 'https://jm-rivera.github.io/pydeflate/');
    assert.equal(navUrl(page('/docs/build/share')), '/docs/build/share');
});

test('a page title names the site', () => {
    assert.equal(
        corpus.titleOf(page('/docs/build/share')),
        'Share live data or a snapshot — DFO Docs',
    );
});

test('a redirect names its target page path', () => {
    assert.equal(corpus.redirect('get-started/first-steps'), 'start/get-data');
    assert.equal(twinHref('start/get-data'), '/docs/start/get-data.md');
    assert.equal(twinHref(''), '/docs.md');
    assert.equal(corpus.redirect('start/get-data'), undefined);
    assert.deepEqual(corpus.redirectPaths, ['get-started/first-steps']);
});

test('a twin is the title, then the body with links made absolute', () => {
    const twin = docsTwin(page('/docs/tools/oda-reader/getting-started'));

    assert.equal(
        twin,
        [
            '# Getting Started',
            '',
            '```bash',
            'uv add oda-reader',
            '```',
            '',
            'Back to the [package overview](/docs/tools/oda-reader), or deflate the figures with [pydeflate](/docs/tools/pydeflate).',
            '',
        ].join('\n'),
    );
});

test('a twin writes a tab set as plain Markdown', () => {
    const twin = docsTwin(page('/docs/build/share'));

    assert.doesNotMatch(twin, /:::|::tab/);
    assert.match(twin, /\n\*\*Live data\*\*\n\n1\. Open the share dialog\./);
    assert.match(twin, /\n\*\*Snapshot\*\*\n\n1\. Open the share dialog\./);
    assert.match(twin, /\[embed it\]\(\/docs\/build\/embed\)/);
});

test('a twin rewrites each relative destination where it is written, and only there', () => {
    const rows: [string, string][] = [
        ['[a](embed.md)', '[a](/docs/build/embed)'],
        // A title that repeats the URL keeps its text.
        ['[a](embed.md "embed.md")', '[a](/docs/build/embed "embed.md")'],
        ["[a](embed.md 'see embed.md')", "[a](/docs/build/embed 'see embed.md')"],
        ['[embed.md]: embed.md "embed.md"', '[embed.md]: /docs/build/embed "embed.md"'],
        // A destination written with an escape or an entity decodes to node.url.
        ['[a](em\\_bed.md "em_bed.md")', '[a](/docs/build/em_bed "em_bed.md")'],
        ['[a](em&#95;bed.md "em_bed.md")', '[a](/docs/build/em_bed "em_bed.md")'],
        ['[a](<embed.md> "embed.md")', '[a](</docs/build/embed> "embed.md")'],
        // An image inside a link text: each destination is its own.
        ['[![i](x.png)](embed.md)', '[![i](/docs/build/x.png)](/docs/build/embed)'],
        ['![a](x.png "x.png")', '![a](/docs/build/x.png "x.png")'],
        ['[a](/docs/data "embed.md")', '[a](/docs/data "embed.md")'],
    ];

    for (const [markdown, expected] of rows) {
        assert.equal(rewriteTwinLinks('build/share.md', markdown), expected, markdown);
    }
});
