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
        ['/docs/build/share', [{ title: 'Docs', href: '/docs' }, { title: 'Build with the DFO' }]],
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
    assert.equal(corpus.redirect('get-started/first-steps'), 'get-started/get-data');
    assert.equal(corpus.redirect('get-started/get-data'), undefined);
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
