/**
 * Docs search over the fixture corpus (fixtures/corpus): a query finds its
 * page and passage, excerpts read as prose without the corpus's block
 * syntax, a new corpus object gets its own index, and the route's handler
 * refuses a caller over its allowance with 429.
 */
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

import '../../test/serverModules.ts';

const { openDocsCorpus } = await import('@/lib/docs/source/source');
const { searchDocs } = await import('@/lib/docs/search/search');
const { createDocsSearchHandler } = await import('@/lib/docs/search/handler');
const { createFallbackCounter } = await import('@/lib/proxy/limitFallback');
const { remarkHeadingIds } = await import('@/lib/docs/search/headingIds');
const { remarkAlerts, remarkMermaid, remarkTabs } = await import('@/lib/docs/source/remark');

const FIXTURE = path.join(import.meta.dirname, 'fixtures/corpus');

const corpus = await openDocsCorpus(FIXTURE);

/** A copy of the fixture corpus with `files` (path → Markdown) added. */
const corpusWith = async (
    t: test.TestContext,
    files: Record<string, string>,
): Promise<Awaited<ReturnType<typeof openDocsCorpus>>> => {
    const dir = mkdtempSync(path.join(tmpdir(), 'docs-search-'));

    t.after(() => rmSync(dir, { recursive: true, force: true }));
    cpSync(FIXTURE, dir, { recursive: true });

    for (const [file, markdown] of Object.entries(files)) {
        writeFileSync(path.join(dir, file), markdown);
    }

    return openDocsCorpus(dir);
};

/** The heading ids of `markdown` rendered with the remark plugins Markdown.tsx
 *  runs before its link rewrite, in the same order. */
const renderedIds = (markdown: string): string[] =>
    [
        ...renderToStaticMarkup(
            createElement(
                ReactMarkdown,
                {
                    remarkPlugins: [
                        remarkGfm,
                        remarkHeadingIds,
                        remarkAlerts,
                        remarkTabs,
                        remarkMermaid,
                    ],
                },
                markdown,
            ),
        ).matchAll(/<h[1-6] id="([^"]+)"/g),
    ].map((match) => match[1]!);

test('a query finds its page, heading and passage', async () => {
    for (const [query, expected] of [
        [
            'older sector list',
            {
                title: 'Get data',
                url: '/docs/get-started/get-data#download-a-file',
                twin: '/docs/get-started/get-data.md',
                section: 'Get started',
                heading: 'Download a file',
                excerpt: 'Figures before 2010 use an older sector list.',
            },
        ],
        [
            'snapshot',
            {
                title: 'Share live data or a snapshot',
                url: '/docs/build/share#live-or-snapshot',
                twin: '/docs/build/share.md',
                section: 'Build with the DFO',
                heading: 'Live or snapshot',
            },
        ],
        // An external package's page has a twin like any other.
        ['pydeflate', { url: '/docs/tools/pydeflate', twin: '/docs/tools/pydeflate.md' }],
    ] as const) {
        const [top] = await searchDocs(corpus, query, 5);

        assert.ok(top, query);

        for (const [key, value] of Object.entries(expected)) {
            assert.equal(top[key as keyof typeof top], value, `${query}: ${key}`);
        }
    }
});

test('excerpts carry no alert markers, quote marks, tab lines or emphasis marks', async () => {
    const results = (
        await Promise.all(
            ['licence', 'publisher', 'API key', 'example question', 'Live Data', 'Route'].map(
                (query) => searchDocs(corpus, query, 10),
            ),
        )
    ).flat();

    assert.ok(results.length >= 6);

    for (const { excerpt } of results) {
        assert.doesNotMatch(excerpt, /\[!|^>|:::|::tab|\*\*|\|/, excerpt);
    }

    const [licence] = await searchDocs(corpus, 'licence', 1);

    assert.equal(licence?.excerpt, "Every download carries the source's licence.");
});

test('every search anchor is a heading id on the rendered page', async (t) => {
    const repeated = await corpusWith(t, {
        'build/changelog.md':
            '---\nid: hub/build/changelog\ntitle: Changelog\n---\n\n## Added\n\nA walrus.\n\n## Added\n\nA narwhal.\n',
    });
    const [narwhal] = await searchDocs(repeated, 'narwhal', 1);

    assert.equal(narwhal?.url, '/docs/build/changelog#added-1');

    const pages = repeated.source.getPages();

    for (const page of pages) {
        const { headings } = await page.data.structuredData();

        assert.deepEqual(
            renderedIds(page.data.content),
            headings.map(({ id }) => id),
            page.url,
        );
    }

    assert.ok(pages.length > 10);
});

test('a query gets `limit` pages when each page has many matching passages', async (t) => {
    const passages = Array.from(
        { length: 10 },
        (_, index) => `## Part ${index}\n\nThe zephyr blows ${index} times.\n`,
    ).join('\n');
    const many = await corpusWith(
        t,
        Object.fromEntries(
            Array.from({ length: 12 }, (_, index) => [
                `build/wind-${index}.md`,
                `---\nid: hub/build/wind-${index}\ntitle: Wind ${index}\n---\n\n${passages}`,
            ]),
        ),
    );
    const results = await searchDocs(many, 'zephyr', 11);

    assert.equal(results.length, 11);
    assert.equal(new Set(results.map(({ title }) => title)).size, 11);

    for (const { heading, excerpt } of results) {
        assert.match(heading ?? '', /^Part \d$/);
        assert.match(excerpt, /zephyr/);
    }
});

test('a new corpus object gets its own index', async (t) => {
    const dir = mkdtempSync(path.join(tmpdir(), 'docs-search-'));

    t.after(() => rmSync(dir, { recursive: true, force: true }));
    cpSync(FIXTURE, dir, { recursive: true });

    const before = await openDocsCorpus(dir);

    assert.deepEqual(await searchDocs(before, 'quasar', 5), []);

    writeFileSync(
        path.join(dir, 'build/quasar.md'),
        '---\nid: hub/build/quasar\ntitle: Quasar\n---\n\nA quasar page.\n',
    );

    const after = await openDocsCorpus(dir);
    const [found] = await searchDocs(after, 'quasar', 5);

    assert.equal(found?.url, '/docs/build/quasar');
    assert.deepEqual(await searchDocs(before, 'quasar', 5), []);
});

test('the route answers JSON within the allowance and 429 with Retry-After over it', async () => {
    // The site's in-memory window counter, which the limiter falls back on.
    const counter = createFallbackCounter(60);
    const GET = createDocsSearchHandler({
        corpus: async () => corpus,
        hit: async () => counter.hit('api:docs-search:192.0.2.1', 2),
    });
    const url = 'http://localhost/api/docs/search?query=snapshot&limit=3';

    const first = await GET(new Request(url));
    const body = (await first.json()) as { version: string; results: { url: string }[] };

    assert.equal(first.status, 200);
    assert.equal(body.version, corpus.version);
    assert.equal(body.results[0]?.url, '/docs/build/share#live-or-snapshot');

    assert.equal((await GET(new Request(url.replace('limit=3', 'limit=0')))).status, 400);

    const refused = await GET(new Request(url));

    assert.equal(refused.status, 429);
    assert.ok(Number(refused.headers.get('Retry-After')) > 0);
    assert.equal(((await refused.json()) as { code: string }).code, 'rate_limited');
});
