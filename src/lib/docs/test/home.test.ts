/**
 * The docs home's links: each takes its title and note from its page, and a
 * path the corpus holds no page for is dropped and listed. The lede is the
 * opening of the corpus home.
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';

import '../../test/serverModules.ts';

const { openDocsCorpus } = await import('@/lib/docs/source/source');
const { docsHomeLede, resolveDocsHome } = await import('@/lib/docs/layout/home');

const FIXTURE = path.join(import.meta.dirname, 'fixtures/corpus');

const corpus = await openDocsCorpus(FIXTURE);

test('a home path with no page is dropped and listed as missing', () => {
    const dropped = 'use/studio';
    // Every home path is a page except `dropped`.
    const home = resolveDocsHome({
        source: {
            getPage: (slugs) =>
                slugs.join('/') === dropped
                    ? undefined
                    : { data: { title: slugs.join('/'), description: 'note' } },
        },
    });
    const shown = [...home.jobs.flatMap((job) => job.links), ...home.machines, ...home.setup].map(
        (link) => link.href,
    );

    assert.deepEqual(home.missing, [dropped]);
    assert.ok(!shown.includes(`/docs/${dropped}`));
    assert.ok(shown.includes('/docs/use/find-a-figure'));
});

test('a home link takes its title and note from its page', () => {
    const home = resolveDocsHome(corpus);
    const link = home.jobs
        .flatMap((job) => job.links)
        .find((entry) => entry.href === '/docs/data/where-the-numbers-come-from');
    const page = corpus.source.getPage(['data', 'where-the-numbers-come-from']);

    assert.ok(link && page);
    assert.deepEqual(link, {
        title: page.data.title,
        href: '/docs/data/where-the-numbers-come-from',
        note: page.data.description,
    });
});

test('the lede is the opening sentences of the home, links resolved', () => {
    const home = corpus.source.getPage([]);

    assert.ok(home);
    assert.deepEqual(docsHomeLede(home.path, home.data.content, 1), [
        { text: 'The DFO brings development finance data into one ' },
        { text: 'knowledge graph', href: '/docs/data/where-the-numbers-come-from' },
        { text: '.' },
    ]);
    assert.deepEqual(
        docsHomeLede('index.md', 'Free. E.g. aid flows, in U.S. dollars. A third one.', 2),
        [{ text: 'Free. E.g. aid flows, in U.S. dollars.' }],
    );
});
