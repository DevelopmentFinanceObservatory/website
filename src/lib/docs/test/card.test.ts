/**
 * The words on a docs page's link-preview card (src/app/docs-card) over the
 * fixture corpus, and the site's card (undefined) for a path the corpus lacks
 * or redirects and while no corpus is served. The route itself is a .tsx
 * module, which `node --test` cannot load.
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';

import '../../test/serverModules.ts';

process.env.DOCS_CORPUS_DIR = path.join(import.meta.dirname, 'fixtures/corpus');

const { docsCard } = await import('@/lib/docs/card');
const { shorten } = await import('@/lib/shorten');

const cases: [string, string[], unknown][] = [
    [
        'an essay names the blog, its author and its date',
        ['tech-blog', 'first-essay'],
        { kicker: 'Technical blog', title: 'A first essay', line: 'The DFO team · 1 Dec 2026' },
    ],
    [
        'a page names its tab and its description',
        ['start', 'quickstart'],
        {
            kicker: 'Docs · Get started',
            title: 'SDK quickstart',
            line: 'Fetch a dataset with the SDK.',
        },
    ],
    [
        'a page without a description has no line',
        ['tools', 'pydeflate'],
        { kicker: 'Docs · Build', title: 'pydeflate', line: undefined },
    ],
    [
        'the home page names the site',
        [],
        {
            kicker: 'Development Finance Observatory',
            title: 'Documentation',
            line: 'What the Development Finance Observatory is and which tool fits your task.',
        },
    ],
    [
        'the blog index names the site',
        ['tech-blog'],
        {
            kicker: 'Development Finance Observatory',
            title: 'Technical blog',
            line: 'How the DFO is built and why.',
        },
    ],
    ['a redirected path gets the site card', ['get-started', 'first-steps'], undefined],
    ['an unknown path gets the site card', ['no', 'such', 'page'], undefined],
];

for (const [name, slug, expected] of cases) {
    test(name, async () => {
        assert.deepEqual(await docsCard(slug), expected);
    });
}

test('without a corpus every path gets the site card', async (t) => {
    const dir = process.env.DOCS_CORPUS_DIR;

    delete process.env.DOCS_CORPUS_DIR;
    t.mock.method(console, 'error', () => undefined);
    t.after(() => {
        process.env.DOCS_CORPUS_DIR = dir;
    });

    assert.equal(await docsCard(['start', 'quickstart']), undefined);
});

test('shorten cuts long text at a word break and marks the cut', () => {
    const text = 'How the Development Finance Observatory turns its sources into one graph';
    const short = shorten(text, 40);

    assert.ok(short.length <= 40);
    assert.ok(short.endsWith('…'));
    assert.ok(text.startsWith(short.slice(0, -1)));
    assert.ok(text[short.length - 1] === ' ', 'cut at a word break');
    assert.equal(shorten('Short', 40), 'Short');
});
