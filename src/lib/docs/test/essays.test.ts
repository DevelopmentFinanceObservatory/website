/**
 * The Technical blog over the fixture corpus plus a `tech-blog` folder: the
 * essay list, the RSS route, the twins and llms.txt, and the corpus schema's
 * refusal of an essay without a date.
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
 *  and `tech-blog` added to the root nav and its tab. */
const corpusWith = (files: Record<string, string>): string => {
    const dir = mkdtempSync(path.join(tmpdir(), 'docs-essays-'));

    cpSync(FIXTURE, dir, { recursive: true });

    const metaPath = path.join(dir, 'meta.json');
    const meta = JSON.parse(readFileSync(metaPath, 'utf8')) as {
        pages: string[];
        tabs: { title: string; paths: string[] }[];
    };

    meta.pages.push('tech-blog');
    meta.tabs.find((tab) => tab.title === 'Technical blog')!.paths.push('tech-blog');
    writeFileSync(metaPath, JSON.stringify(meta));

    for (const [name, text] of Object.entries(files)) {
        mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
        writeFileSync(path.join(dir, name), text);
    }

    return dir;
};

const BLOG = {
    'tech-blog/meta.json': JSON.stringify({
        title: 'Technical blog',
        pages: ['old', 'mid', 'new'],
    }),
    'tech-blog/index.md': page(
        'id: "hub/tech-blog"\ntitle: "Technical blog"\ndescription: "How it is built & why."\ntemplate: "essay-index"\n',
        '',
    ),
    'tech-blog/old.md': page(
        'id: "hub/tech-blog/old"\ntitle: "Old"\ntemplate: "essay"\ndate: "2026-01-05"\nauthor: "Ana <ana>"\n',
        `${'word '.repeat(221)}\n`,
    ),
    'tech-blog/mid.md': page(
        'id: "hub/tech-blog/mid"\ntitle: "Mid"\ntemplate: "essay"\ndate: "2026-06-10"\ntags: ["methods", "data", "methods"]\n',
    ),
    'tech-blog/new.md': page(
        'id: "hub/tech-blog/new"\ntitle: "New"\ndescription: "Two ids."\ntemplate: "essay"\ndate: "2026-12-03"\ntags: ["data model", "provenance"]\nstatus: "draft"\n',
    ),
};

process.env.DOCS_CORPUS_DIR = corpusWith(BLOG);

const { docsTwin, openDocsCorpus } = await import('@/lib/docs/source/source');
const { essays, essaysFeed, essayDay, essayOf, latestEssay, ESSAY_AUTHOR } =
    await import('@/lib/docs/source/essays');
const { patternOf } = await import('@/lib/docs/source/patterns');
const { docsNavTree } = await import('@/lib/docs/layout/navTree');
const { llmsIndex } = await import('@/lib/docs/llms/build');
const rss = await import('@/app/(site)/docs/tech-blog/rss.xml/route');

const corpus = await openDocsCorpus(process.env.DOCS_CORPUS_DIR);

test('essays list newest first with their dates, bylines and reading times', () => {
    assert.deepEqual(
        essays(corpus).map(({ url, day, author, minutes, tags, draft }) => ({
            url,
            day,
            author,
            minutes,
            tags,
            draft,
        })),
        [
            {
                url: '/docs/tech-blog/new',
                day: '2026-12-03',
                author: ESSAY_AUTHOR,
                minutes: 1,
                tags: ['data model', 'provenance'],
                draft: true,
            },
            // A repeated tag shows once.
            {
                url: '/docs/tech-blog/mid',
                day: '2026-06-10',
                author: ESSAY_AUTHOR,
                minutes: 1,
                tags: ['methods', 'data'],
                draft: false,
            },
            // 222 words at 220 a minute round up to 2.
            {
                url: '/docs/tech-blog/old',
                day: '2026-01-05',
                author: 'Ana <ana>',
                minutes: 2,
                tags: [],
                draft: false,
            },
        ],
    );
    assert.equal(essayDay(essays(corpus)[0]!), '3 Dec 2026');
    // The docs home's latest essay skips the draft.
    assert.equal(latestEssay(corpus)?.url, '/docs/tech-blog/mid');
});

const feed = async (flag: string): Promise<Response> => {
    process.env.DOCS_FUMADOCS = flag;
    const original = console.log;

    console.log = () => {};

    try {
        return await rss.GET(new Request('http://localhost/docs/tech-blog/rss.xml'));
    } finally {
        console.log = original;
    }
};

test('the feed carries one escaped item per finished essay while the docs flag is on', async () => {
    assert.equal((await feed('off')).status, 404);

    const response = await feed('on');
    const xml = await response.text();

    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type') ?? '', /^application\/rss\+xml/);
    assert.deepEqual(
        [...xml.matchAll(/<item>[\s\S]*?<link>([^<]*)<\/link>/g)].map((match) => match[1]),
        [
            'https://developmentfinance.org/docs/tech-blog/mid',
            'https://developmentfinance.org/docs/tech-blog/old',
        ],
    );
    // The draft is left out, and the channel dates from the newest item.
    assert.doesNotMatch(xml, /tech-blog\/new/);
    assert.match(xml, /<lastBuildDate>Wed, 10 Jun 2026 00:00:00 GMT<\/lastBuildDate>/);
    assert.match(xml, /<pubDate>Mon, 05 Jan 2026 00:00:00 GMT<\/pubDate>/);
    assert.match(xml, /<dc:creator>Ana &#60;ana&#62;<\/dc:creator>/);
    assert.match(xml, /<description>How it is built &#38; why\.<\/description>/);
    assert.equal(xml.match(/<category>/g)?.length, 2);
});

test('essays keep their twins and their lines in llms.txt', () => {
    const essay = corpus.source.getPage(['tech-blog', 'new'])!;

    assert.match(docsTwin(essay), /^# New\n\nBody\.\n/);
    assert.match(
        llmsIndex(corpus),
        /^- Draft: \[New\]\(https:\/\/developmentfinance\.org\/docs\/tech-blog\/new\.md\): Two ids\.$/m,
    );
});

// The docs pointer refuses a version that loads fewer pages than it has .md
// files (pointer.test.ts), so a page the schema refuses refuses the version.
test('the blog stays out of the corpus until it has a finished essay', async () => {
    const blogTab = (opened: Awaited<ReturnType<typeof openDocsCorpus>>) =>
        docsNavTree(opened, undefined).tabs.find((tab) => tab.title === 'Technical blog');
    const drafts = await openDocsCorpus(
        corpusWith({
            'tech-blog/meta.json': JSON.stringify({ title: 'Technical blog', pages: ['new'] }),
            'tech-blog/index.md': BLOG['tech-blog/index.md'],
            'tech-blog/new.md': BLOG['tech-blog/new.md'],
        }),
    );

    assert.equal(blogTab(corpus)?.url, '/docs/tech-blog');
    assert.equal(blogTab(drafts), undefined);
    assert.deepEqual(
        drafts.source.getPages().filter((page) => page.url.startsWith('/docs/tech-blog')),
        [],
    );
    assert.ok(drafts.source.getPage([]));
    assert.equal(essaysFeed(drafts), undefined);
});

test('the corpus schema refuses an essay with no date or a bad one', async (t) => {
    const logged = t.mock.method(console, 'error', () => {});

    for (const date of ['', 'date: "3 Dec 2026"\n', 'date: "2026-02-30"\n']) {
        const dir = corpusWith({
            ...BLOG,
            'tech-blog/new.md': page(`id: "x"\ntitle: "New"\ntemplate: "essay"\n${date}`),
        });
        const opened = await openDocsCorpus(dir);

        assert.equal(opened.source.getPage(['tech-blog', 'new']), undefined, date);
        assert.match(
            String(logged.mock.calls.at(-1)?.arguments[1]),
            /tech-blog\/new\.md": date:/,
            date,
        );
    }
});

// Template keys are optional and additive (contract "Pages"), so a template
// the site does not know leaves the page in the corpus as a plain page.
test('a page with a template the site does not know loads as a plain page', async (t) => {
    const logged = t.mock.method(console, 'error', () => {});
    const opened = await openDocsCorpus(
        corpusWith({
            ...BLOG,
            'tech-blog/new.md': page('id: "x"\ntitle: "New"\ntemplate: "future"\n'),
        }),
    );
    const future = opened.source.getPage(['tech-blog', 'new']);

    assert.ok(future);
    assert.equal(logged.mock.callCount(), 0);
    assert.deepEqual([essayOf(future), patternOf(opened, future)], [undefined, undefined]);
    assert.equal(docsTwin(future), '# New\n\nBody.\n');
});
