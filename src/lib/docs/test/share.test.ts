/**
 * A docs page's link-preview metadata and schema.org JSON-LD over the
 * fixture corpus: the alternates kept beside the canonical link, an essay's
 * Open Graph and Slack labels, a page without a description, both author
 * branches, and the breadcrumb.
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';

import '../../test/serverModules.ts';

process.env.DOCS_CORPUS_DIR = path.join(import.meta.dirname, 'fixtures/corpus');

const { docsPageMetadata, docsStructuredData } = await import('@/lib/docs/share');
const { docsCorpus } = await import('@/lib/docs/source/source');
const { DFO_ORGANIZATION } = await import('@/lib/site');

const ORIGIN = 'http://localhost:3121';
const corpus = await docsCorpus();
const v = encodeURIComponent(corpus.version);

const pageAt = (slug: string[]) => {
    const page = corpus.source.getPage(slug);

    assert.ok(page, slug.join('/'));

    return page;
};

/** `page` with another byline, as an essay that names its author. */
const withAuthor = (page: ReturnType<typeof pageAt>, author: string): typeof page => ({
    ...page,
    data: { ...page.data, frontmatter: { ...page.data.frontmatter, author } },
});

type Graph = { '@graph': Record<string, unknown>[] };

const graphOf = (page: ReturnType<typeof pageAt>): Graph['@graph'] =>
    (docsStructuredData(corpus, page) as Graph)['@graph'];

test('the canonical link sits beside the Markdown twin and, on the blog index, the feed', () => {
    for (const [slug, types] of [
        [['start', 'quickstart'], { 'text/markdown': '/docs/start/quickstart.md' }],
        [
            ['tech-blog'],
            {
                'text/markdown': '/docs/tech-blog.md',
                'application/rss+xml': '/docs/tech-blog/rss.xml',
            },
        ],
        [[], { 'text/markdown': '/docs.md' }],
    ] as const) {
        const page = pageAt([...slug]);

        assert.deepEqual(docsPageMetadata(corpus, page, ORIGIN).alternates, {
            canonical: `https://developmentfinance.org${page.url}`,
            types,
        });
    }
});

test('an essay previews with its own title, card, date, author and reading time', () => {
    const metadata = docsPageMetadata(corpus, pageAt(['tech-blog', 'first-essay']), ORIGIN);

    assert.equal(metadata.title, 'A first essay — DFO Docs');
    assert.deepEqual(metadata.openGraph, {
        type: 'article',
        siteName: 'Development Finance Observatory',
        title: 'A first essay',
        description: 'What the DFO is.',
        url: `${ORIGIN}/docs/tech-blog/first-essay`,
        images: {
            url: `${ORIGIN}/docs-card/tech-blog/first-essay?v=${v}`,
            width: 1200,
            height: 630,
            type: 'image/png',
            alt: 'Technical blog: A first essay. The DFO team · 1 Dec 2026',
        },
        publishedTime: '2026-12-01',
        authors: ['The DFO team'],
    });
    assert.deepEqual(metadata.other, {
        'twitter:label1': 'Written by',
        'twitter:data1': 'The DFO team',
        'twitter:label2': 'Reading time',
        'twitter:data2': '1 min read',
    });
});

test('a page without a description previews without one', () => {
    const metadata = docsPageMetadata(corpus, pageAt(['tools', 'pydeflate']), ORIGIN);

    assert.equal(metadata.description, undefined);
    assert.ok(metadata.openGraph);
    assert.equal('description' in metadata.openGraph, false);
    assert.equal('other' in metadata, false);
});

test('the docs home previews as the documentation, its card at /docs-card', () => {
    const { openGraph } = docsPageMetadata(corpus, pageAt([]), ORIGIN);

    const images = openGraph?.images;

    assert.equal(openGraph?.title, 'Documentation');
    assert.ok(images && typeof images === 'object' && 'url' in images);
    assert.equal(images.url, `${ORIGIN}/docs-card?v=${v}`);
});

test("the team's byline names the Observatory as author, any other byline a person", () => {
    const essay = pageAt(['tech-blog', 'first-essay']);

    assert.deepEqual(graphOf(essay)[0]?.author, DFO_ORGANIZATION);
    assert.deepEqual(graphOf(withAuthor(essay, 'Ada Lovelace'))[0]?.author, {
        '@type': 'Person',
        name: 'Ada Lovelace',
    });
});

test('each page carries its schema.org type', () => {
    assert.equal(graphOf(pageAt(['tech-blog', 'first-essay']))[0]?.['@type'], 'BlogPosting');
    assert.equal(graphOf(pageAt(['tech-blog']))[0]?.['@type'], 'Blog');
    assert.equal(graphOf(pageAt(['start', 'quickstart']))[0]?.['@type'], 'TechArticle');
});

test('the breadcrumb lists the linked crumbs, then the page itself', () => {
    // The trail is Docs, then the "Get started" folder, which has no page.
    assert.deepEqual(graphOf(pageAt(['start', 'quickstart']))[1], {
        '@type': 'BreadcrumbList',
        itemListElement: [
            {
                '@type': 'ListItem',
                position: 1,
                name: 'Docs',
                item: 'https://developmentfinance.org/docs',
            },
            {
                '@type': 'ListItem',
                position: 2,
                name: 'SDK quickstart',
                item: 'https://developmentfinance.org/docs/start/quickstart',
            },
        ],
    });
    assert.equal(graphOf(pageAt([])).length, 1);
});
