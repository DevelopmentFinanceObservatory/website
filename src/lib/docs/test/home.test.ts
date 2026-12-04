/**
 * The docs home's text comes from the corpus home's `home` block, and a corpus
 * home without one gives no home. Each link takes its title and note from its
 * page, and a path the corpus holds no page for is dropped and listed. The lede is the
 * opening of the corpus home.
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';

import type { DocsHomeBlock } from '../source/source.ts';

import '../../test/serverModules.ts';

const { openDocsCorpus } = await import('@/lib/docs/source/source');
const { docsHomeLede, resolveDocsHome } = await import('@/lib/docs/layout/home');

const FIXTURE = path.join(import.meta.dirname, 'fixtures/corpus');

const corpus = await openDocsCorpus(FIXTURE);

// A corpus whose home carries `home` (or none, when it is undefined) and
// whose every other path is a page except `dropped`.
const fakeCorpus = (home: DocsHomeBlock | undefined, dropped?: string) => ({
    source: {
        getPage: (slugs: string[]) =>
            slugs.join('/') === dropped
                ? undefined
                : {
                      data: {
                          title: slugs.join('/'),
                          description: 'note',
                          frontmatter: slugs.length === 0 ? { home } : {},
                      },
                  },
    },
});

const BLOCK: DocsHomeBlock = {
    heading: 'Heading',
    jobs: [
        {
            name: 'Job',
            title: 'Title',
            lede: 'Lede',
            pages: ['start/use-the-website', 'data/cite'],
        },
    ],
    connect: { title: 'Connect', text: 'Text', pages: ['start/connect-an-assistant'] },
};

test('a home path with no page is dropped and listed as missing', () => {
    const dropped = 'start/use-the-website';
    const home = resolveDocsHome(fakeCorpus(BLOCK, dropped));

    assert.ok(home);

    const shown = [
        ...home.jobs.flatMap((job) => job.links),
        ...home.machines,
        ...home.connect.links,
    ].map((link) => link.href);

    assert.deepEqual(home.missing, [dropped]);
    assert.ok(!shown.includes(`/docs/${dropped}`));
    assert.ok(shown.includes('/docs/data/cite'));
    assert.ok(shown.includes('/docs/start/connect-an-assistant'));
});

test('a corpus home without a home block gives no home', () => {
    assert.equal(resolveDocsHome(fakeCorpus(undefined)), null);
});

test('the home takes its text from the corpus home block', () => {
    const home = resolveDocsHome(corpus);
    const block = corpus.source.getPage([])?.data.frontmatter.home;

    assert.ok(home && block);
    assert.equal(home.heading, block.heading);
    assert.deepEqual(
        home.jobs.map(({ name, title, lede }) => ({ name, title, lede })),
        block.jobs.map(({ name, title, lede }) => ({ name, title, lede })),
    );
    assert.equal(home.connect.title, block.connect.title);
    assert.equal(home.connect.text, block.connect.text);
    assert.deepEqual(home.missing, []);
});

test('a home link takes its title and note from its page', () => {
    const home = resolveDocsHome(corpus);
    const link = home?.jobs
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
