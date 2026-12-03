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

import '../../test/serverModules.ts';

const { openDocsCorpus } = await import('@/lib/docs/source/source');
const { searchDocs } = await import('@/lib/docs/search/search');
const { createDocsSearchHandler } = await import('@/lib/docs/search/handler');
const { createFallbackCounter } = await import('@/lib/proxy/limitFallback');

const FIXTURE = path.join(import.meta.dirname, 'fixtures/corpus');

const corpus = await openDocsCorpus(FIXTURE);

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
        // An external package's page has no twin.
        ['pydeflate', { url: '/docs/tools/pydeflate', twin: null }],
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
