/**
 * The Build tab's patterns over the fixture corpus plus a
 * `build/patterns` folder: the pattern list with each pattern's building
 * blocks, the twins and llms.txt, and the corpus schema's refusal of
 * `blocks` that is not a list of paths.
 */
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

import '../../test/serverModules.ts';

const FIXTURE = path.join(import.meta.dirname, 'fixtures/corpus');

const page = (front: string, body = 'Body.\n') => `---\n${front}---\n\n${body}`;

/** The fixture corpus in a temporary directory, with `files` written over it
 *  and `patterns` added to the `build` folder's nav. */
const corpusWith = (files: Record<string, string>): string => {
    const dir = mkdtempSync(path.join(tmpdir(), 'docs-patterns-'));

    cpSync(FIXTURE, dir, { recursive: true });

    const metaPath = path.join(dir, 'build/meta.json');
    const meta = JSON.parse(readFileSync(metaPath, 'utf8')) as { pages: string[] };

    meta.pages.unshift('patterns');
    writeFileSync(metaPath, JSON.stringify(meta));

    for (const [name, text] of Object.entries(files)) {
        mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
        writeFileSync(path.join(dir, name), text);
    }

    return dir;
};

const PATTERNS = {
    'build/patterns/meta.json': JSON.stringify({ title: 'Patterns', pages: ['live', 'saved'] }),
    'build/patterns/index.md': page(
        'id: "hub/build/patterns"\ntitle: "Patterns"\ntemplate: "pattern-index"\n',
    ),
    'build/patterns/live.md': page(
        'id: "hub/build/patterns/live"\ntitle: "A live figure"\ndescription: "Redraws."\ntemplate: "pattern"\nstatus: "draft"\nblocks: ["start/use-the-website", "build/gone", "build/embed", "start/use-the-website"]\n',
    ),
    'build/patterns/saved.md': page(
        'id: "hub/build/patterns/saved"\ntitle: "A fixed figure"\ntemplate: "pattern"\n',
    ),
};

process.env.DOCS_CORPUS_DIR = corpusWith(PATTERNS);

const { docsTwin, openDocsCorpus } = await import('@/lib/docs/source/source');
const { patternOf, patterns } = await import('@/lib/docs/source/patterns');
const { llmsIndex } = await import('@/lib/docs/llms/build');

const corpus = await openDocsCorpus(process.env.DOCS_CORPUS_DIR);

test('patterns list by title with their building blocks by page title', () => {
    const studio = corpus.source.getPage(['start', 'use-the-website'])!;
    const embed = corpus.source.getPage(['build', 'embed'])!;

    assert.deepEqual(
        patterns(corpus).map(({ url, draft, blocks }) => ({ url, draft, blocks })),
        [
            { url: '/docs/build/patterns/saved', draft: false, blocks: [] },
            // A block naming no page drops out, and a repeated one shows once.
            {
                url: '/docs/build/patterns/live',
                draft: true,
                blocks: [
                    { title: studio.data.title, url: '/docs/start/use-the-website' },
                    { title: embed.data.title, url: '/docs/build/embed' },
                ],
            },
        ],
    );
    assert.equal(patternOf(corpus, corpus.source.getPage(['build', 'patterns'])!), undefined);
});

test('patterns keep their twins and their lines in llms.txt, a draft marked', () => {
    const live = corpus.source.getPage(['build', 'patterns', 'live'])!;

    assert.match(docsTwin(live), /^# A live figure\n\nBody\.\n/);
    assert.match(
        llmsIndex(corpus),
        /^- Draft: \[A live figure\]\(https:\/\/developmentfinance\.org\/docs\/build\/patterns\/live\.md\): Redraws\.$/m,
    );
    assert.match(llmsIndex(corpus), /^- \[A fixed figure\]\(/m);
});

// The docs pointer refuses a version that loads fewer pages than it has .md
// files (pointer.test.ts), so a page the schema refuses refuses the version.
test('the corpus schema refuses blocks that are not a list of paths', async (t) => {
    const logged = t.mock.method(console, 'error', () => {});

    for (const blocks of [
        'blocks: "use/studio"\n',
        'blocks: [{ label: "Embed" }]\n',
        'blocks: [""]\n',
    ]) {
        const dir = corpusWith({
            ...PATTERNS,
            'build/patterns/live.md': page(
                `id: "x"\ntitle: "Live"\ntemplate: "pattern"\n${blocks}`,
            ),
        });
        const opened = await openDocsCorpus(dir);

        assert.equal(opened.source.getPage(['build', 'patterns', 'live']), undefined, blocks);
        assert.match(
            String(logged.mock.calls.at(-1)?.arguments.join(' ')),
            /patterns\/live\.md/,
            blocks,
        );
    }
});
