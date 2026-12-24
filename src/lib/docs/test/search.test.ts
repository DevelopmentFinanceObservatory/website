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

import { createElement, Fragment } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import '../../test/serverModules.ts';

import type { DocsSourcePage } from '@/lib/docs/source/source';

const { openDocsCorpus } = await import('@/lib/docs/source/source');
const { searchDocs, MAX_SECTIONS } = await import('@/lib/docs/search/search');
const { excerptOf, matchRanges, headingPaths, resultsOfQuery, searchQuery, EXCERPT_LENGTH } =
    await import('@/lib/docs/search/text');
const { createDocsSearchHandler } = await import('@/lib/docs/search/handler');
const { createFallbackCounter } = await import('@/lib/proxy/limitFallback');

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

/** The heading ids on `page` as the docs page renders its body: the page's
 *  compiled Markdown (DocsShellPage renders it with its own components,
 *  which keep each heading's id). */
const renderedIds = async (page: DocsSourcePage): Promise<string[]> => {
    const { body } = await (await page.data.load()).render();

    return [
        ...renderToStaticMarkup(createElement(Fragment, null, body)).matchAll(
            /<h[1-6] id="([^"]+)"/g,
        ),
    ].map((match) => match[1]!);
};

test('a query finds its page, heading and passage', async () => {
    for (const [query, expected] of [
        [
            'older sector list',
            {
                title: 'Get data',
                url: '/docs/start/get-data#download-a-file',
                twin: '/docs/start/get-data.md',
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
                section: 'Build',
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
            await renderedIds(page),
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

test('an excerpt keeps the first match in view and its length near 160', () => {
    const filler = (words: number, tag: string) =>
        Array.from({ length: words }, (_, index) => `${tag}${index}`).join(' ');
    const rows: [string, string, string, (excerpt: string) => void][] = [
        ['match at the start', `pin ${filler(60, 'a')}`, 'pin', (e) => assert.match(e, /^pin /)],
        [
            'match in the middle',
            `${filler(40, 'a')} pin ${filler(40, 'b')}`,
            'pin',
            (e) => {
                assert.match(e, /^…/);
                assert.match(e, /…$/);
                assert.match(e, /\bpin\b/);
            },
        ],
        [
            'match at the end',
            `${filler(60, 'a')} pin`,
            'pin',
            (e) => {
                assert.match(e, /^…/);
                assert.match(e, / pin$/);
            },
        ],
        ['no match in the body', filler(60, 'a'), 'pin', (e) => assert.match(e, /^a0 .*…$/)],
        [
            'several terms, first one wins',
            `${filler(40, 'a')} limit ${filler(5, 'b')} rate ${filler(40, 'c')}`,
            'rate limit',
            (e) => assert.match(e, /limit/),
        ],
        [
            'non-ASCII',
            `${filler(40, 'a')} Übersicht über Länder ${filler(40, 'b')}`,
            'übersicht länder',
            (e) => assert.match(e, /Übersicht über Länder/),
        ],
        [
            'long unspaced token before the match',
            `${'x'.repeat(300)} pin ${filler(10, 'b')}`,
            'pin',
            (e) => assert.match(e, /\bpin\b/),
        ],
        [
            'long unspaced text after the match',
            `${filler(5, 'a')} pin ${'日本語'.repeat(200)}`,
            'pin',
            (e) => assert.match(e, /\bpin\b/),
        ],
        [
            'combining marks, decomposed text and a composed query',
            `${filler(40, 'a')} cafe\u0301s de Lie\u0300ge ${filler(40, 'b')}`,
            'cafés',
            (e) => assert.match(e, /cafés de/),
        ],
    ];

    for (const [name, text, query, check] of rows) {
        const excerpt = excerptOf(text, query);

        assert.ok(excerpt.length <= EXCERPT_LENGTH + 2, `${name}: ${excerpt.length}`);
        check(excerpt);
    }

    assert.equal(excerptOf('short text', 'text'), 'short text');
});

test('match ranges cover whole words, case-insensitively, with non-ASCII letters', () => {
    const text = 'Pinned keys, a PIN and épingle; spin is no match.';
    const ranges = matchRanges(text, 'pin ÉPINGLE');

    assert.deepEqual(
        ranges.map(([start, end]) => text.slice(start, end)),
        ['Pinned', 'PIN', 'épingle'],
    );
    assert.deepEqual(matchRanges(text, 'a'), []);
    assert.deepEqual(matchRanges(text, '(*['), []);
});

test('heading paths run from the first heading below the title, skipping code fences', () => {
    const markdown = ['# Title', '## A', '### A1', '```sh', '# not a heading', '```', '## B'].join(
        '\n',
    );
    const headings = ['Title', 'A', 'A1', 'B'].map((content) => ({ id: content, content }));

    assert.deepEqual(
        [...headingPaths(markdown, headings).values()],
        [[], ['A'], ['A', 'A1'], ['B']],
    );
    // A body that does not match its headings falls back to each heading alone, and the level-1 title to no path.
    assert.deepEqual(
        [...headingPaths('# Title\n## A', headings).values()],
        [[], ['A'], ['A1'], ['B']],
    );
});

test('a page lists its matching sections, capped, with their heading paths', async (t) => {
    const parts = Array.from(
        { length: 6 },
        (_, index) =>
            `## Part ${index}\n\n### Detail ${index}\n\nThe zephyr blows ${index} times.\n`,
    ).join('\n');
    const many = await corpusWith(t, {
        'build/wind.md': `---\nid: hub/build/wind\ntitle: Wind\n---\n\n# Wind\n\n${parts}`,
    });
    const [wind] = await searchDocs(many, 'zephyr', 5);

    assert.equal(wind?.sections.length, MAX_SECTIONS);
    assert.deepEqual(wind?.sections[0], {
        url: wind?.url,
        path: wind?.sections[0]?.path,
        excerpt: wind?.excerpt,
    });

    for (const { path, excerpt, url } of wind?.sections ?? []) {
        const n = /#detail-(\d)$/.exec(url)?.[1];

        assert.deepEqual(path, [`Part ${n}`, `Detail ${n}`]);
        assert.match(excerpt, /zephyr/);
        assert.match(url, /^\/docs\/build\/wind#detail-\d$/);
    }
});

test('a section keeps its best passage and always has an excerpt', async (t) => {
    const rows: [string, string, (sections: { path: string[]; excerpt: string }[]) => void][] = [
        [
            'two matching passages under one heading keep the best-ranked',
            '## Wind\n\nZephyr zephyr zephyr.\n\nA long passage about calm weather that mentions a zephyr only once among many other words of no interest.\n',
            (sections) => {
                assert.equal(sections.length, 1);
                assert.equal(sections[0]?.excerpt, 'Zephyr zephyr zephyr.');
            },
        ],
        [
            'a matched heading with no passage under it takes the passage below',
            '## Zephyr\n\n### Calm\n\nStill air only.\n',
            (sections) => {
                assert.deepEqual(sections[0]?.path, ['Zephyr']);
                assert.equal(sections[0]?.excerpt, 'Still air only.');
            },
        ],
        [
            'a heading and its passage both matching still fit three sections',
            ['One', 'Two', 'Three']
                .map((n) => `## Zephyr ${n}\n\nThe zephyr ${n} blows.\n`)
                .join('\n'),
            (sections) => assert.equal(sections.length, MAX_SECTIONS),
        ],
    ];

    for (const [name, body, check] of rows) {
        const wind = await corpusWith(t, {
            'build/wind.md': `---\nid: hub/build/wind\ntitle: Wind\n---\n\n${body}`,
        });
        const [found] = await searchDocs(wind, 'zephyr', 5);

        assert.ok(found, name);
        assert.ok(found.excerpt, name);

        for (const { excerpt } of found.sections) {
            assert.ok(excerpt, name);
        }

        check(found.sections);
    }
});

test('pages rank by where the query matched, then DFO pages before package pages', async (t) => {
    const page = (id: string, title: string, body: string, front = '') =>
        `---\nid: hub/${id}\ntitle: ${title}\n${front}---\n\n${body}\n`;
    const filler = 'A long passage of many plain words that say little about the topic at hand';
    const rows: [string, Record<string, string>, string, string[]][] = [
        [
            'a title match outranks a shorter body match',
            {
                'build/wombat.md': page(
                    'build/wombat',
                    'A field guide to the wombat and its habits',
                    `${filler}.`,
                ),
                'build/burrow.md': page('build/burrow', 'Burrows', 'Wombat.'),
            },
            'wombat',
            ['/docs/build/wombat', '/docs/build/burrow'],
        ],
        [
            'a DFO page comes before a package page that matches in the same place',
            {
                'tools/numbat.md': page('tools/numbat', 'Termites', 'Numbat.'),
                'build/numbat.md': page('build/numbat', 'Ants', `${filler}, numbat.`),
            },
            'numbat',
            ['/docs/build/numbat', '/docs/tools/numbat'],
        ],
        [
            'a keyword match counts as a title match',
            {
                'build/parrot.md': page(
                    'build/parrot',
                    'Night birds',
                    `${filler}.`,
                    'keywords: [kakapo]\n',
                ),
                'build/kakapo.md': page('build/kakapo', 'Islands', 'Kakapo.'),
            },
            'kakapo',
            ['/docs/build/parrot', '/docs/build/kakapo'],
        ],
        [
            'a title holding every query word beats one holding some',
            {
                'build/quokka.md': page('build/quokka', 'Island', 'Island quokka.'),
                'build/rottnest.md': page(
                    'build/rottnest',
                    'Notes on the island home of the quokka',
                    `${filler}.`,
                ),
            },
            'quokka island',
            ['/docs/build/rottnest', '/docs/build/quokka'],
        ],
    ];

    for (const [name, files, query, expected] of rows) {
        const results = await searchDocs(await corpusWith(t, files), query, 10);
        const urls = results.map(({ url }) => url).filter((url) => expected.includes(url));

        assert.deepEqual(urls, expected, name);
    }
});

test('the search box selects only the results of the query in the box', () => {
    const answered = { query: 'aid', rows: ['a', 'b'] };

    assert.deepEqual(resultsOfQuery('  aid ', answered), ['a', 'b']);
    assert.deepEqual(resultsOfQuery('aids', answered), []);
    assert.deepEqual(resultsOfQuery('aid', undefined), []);
});

test('the query cut never leaves half an emoji', () => {
    assert.equal(searchQuery(`${'a'.repeat(199)}😀`), 'a'.repeat(199));
});
