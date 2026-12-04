/**
 * The changelog over the fixture corpus plus a `changelog` folder: the entry
 * list, the RSS route, the twins and llms.txt, and the corpus schema's
 * refusal of an entry without a date or with malformed versions.
 */
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import '../../test/serverModules.ts';

const FIXTURE = path.join(import.meta.dirname, 'fixtures/corpus');

const page = (front: string, body = 'Body.\n') => `---\n${front}---\n\n${body}`;

/** The fixture corpus in a temporary directory, with `files` written over it
 *  and `changelog` added to the root nav and the Reference tab. */
const corpusWith = (files: Record<string, string>): string => {
    const dir = mkdtempSync(path.join(tmpdir(), 'docs-changelog-'));

    cpSync(FIXTURE, dir, { recursive: true });

    const metaPath = path.join(dir, 'meta.json');
    const meta = JSON.parse(readFileSync(metaPath, 'utf8')) as {
        pages: string[];
        tabs: { title: string; paths: string[] }[];
    };

    meta.pages.push('changelog');
    meta.tabs.find((tab) => tab.title === 'Reference')!.paths.push('changelog');
    writeFileSync(metaPath, JSON.stringify(meta));

    for (const [name, text] of Object.entries(files)) {
        mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
        writeFileSync(path.join(dir, name), text);
    }

    return dir;
};

const CHANGELOG = {
    'changelog/meta.json': JSON.stringify({ title: 'Changelog', pages: ['old', 'new', 'sdk'] }),
    'changelog/index.md': page(
        'id: "hub/changelog"\ntitle: "Changelog"\ndescription: "What changed & when."\ntemplate: "changelog"\n',
        '',
    ),
    'changelog/old.md': page(
        'id: "hub/changelog/old"\ntitle: "Old"\ntemplate: "changelog-entry"\ndate: "2026-11-27"\n',
        'See [the new one](new.md).\n',
    ),
    'changelog/new.md': page(
        'id: "hub/changelog/new"\ntitle: "New"\ndescription: "Notes <links>."\ntemplate: "changelog-entry"\ndate: "2026-12-04"\n',
    ),
    'changelog/sdk.md': page(
        'id: "hub/changelog/sdk"\ntitle: "Client 0.9"\ntemplate: "changelog-entry"\ndate: "2026-12-04"\nversions: [{"name": "development-finance (Python)", "version": "0.9.0"}, {"name": "@developmentfinance/client", "version": "0.9.0"}]\n',
    ),
};

process.env.DOCS_CORPUS_DIR = corpusWith(CHANGELOG);

const { docsTwin, openDocsCorpus } = await import('@/lib/docs/source/source');
const { ENTRY_HEADINGS, changelogEntries } = await import('@/lib/docs/source/changelog');
const { llmsIndex } = await import('@/lib/docs/llms/build');
const rss = await import('@/app/(site)/docs/changelog/rss.xml/route');

const corpus = await openDocsCorpus(process.env.DOCS_CORPUS_DIR);

test('entries list newest first, then by title, with their versions', () => {
    assert.deepEqual(
        changelogEntries(corpus).map(({ id, url, day, versions }) => ({ id, url, day, versions })),
        [
            {
                id: 'hub/changelog/sdk',
                url: '/docs/changelog/sdk',
                day: '2026-12-04',
                versions: [
                    { name: 'development-finance (Python)', version: '0.9.0' },
                    { name: '@developmentfinance/client', version: '0.9.0' },
                ],
            },
            {
                id: 'hub/changelog/new',
                url: '/docs/changelog/new',
                day: '2026-12-04',
                versions: [],
            },
            {
                id: 'hub/changelog/old',
                url: '/docs/changelog/old',
                day: '2026-11-27',
                versions: [],
            },
        ],
    );
});

const feed = async (flag: string): Promise<Response> => {
    process.env.DOCS_FUMADOCS = flag;
    const original = console.log;

    console.log = () => {};

    try {
        return await rss.GET(new Request('http://localhost/docs/changelog/rss.xml'));
    } finally {
        console.log = original;
    }
};

test('the feed carries one escaped item per entry while the docs flag is on', async () => {
    assert.equal((await feed('off')).status, 404);

    const response = await feed('on');
    const xml = await response.text();

    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type') ?? '', /^application\/rss\+xml/);
    assert.deepEqual(
        [...xml.matchAll(/<item>[\s\S]*?<link>([^<]*)<\/link>/g)].map((match) => match[1]),
        [
            'https://developmentfinance.org/docs/changelog/sdk',
            'https://developmentfinance.org/docs/changelog/new',
            'https://developmentfinance.org/docs/changelog/old',
        ],
    );
    assert.match(xml, /<lastBuildDate>Fri, 04 Dec 2026 00:00:00 GMT<\/lastBuildDate>/);
    assert.match(xml, /<category>development-finance \(Python\) 0\.9\.0<\/category>/);
    assert.match(xml, /<description>Notes &#60;links&#62;\.<\/description>/);
    assert.match(xml, /<description>What changed &#38; when\.<\/description>/);
});

test('the feed answers 404 while the corpus has no changelog index', async () => {
    const served = (globalThis as Record<symbol, { fixed?: unknown }>)[
        Symbol.for('dfo.docs.served')
    ]!;
    const entries: Record<string, string> = { ...CHANGELOG };

    delete entries['changelog/index.md'];
    const before = process.env.DOCS_CORPUS_DIR;

    process.env.DOCS_CORPUS_DIR = corpusWith(entries);
    served.fixed = undefined;

    try {
        assert.equal((await feed('on')).status, 404);
    } finally {
        process.env.DOCS_CORPUS_DIR = before;
        served.fixed = undefined;
    }
});

// Two entries that both have `## Fixed` would repeat the id `fixed` on the index
// and put an h2 beside the entry title; the index renders their headings
// through ENTRY_HEADINGS. The entry's own page keeps the shell's headings.
test('entry headings on the index sit below the entry title and carry no id', () => {
    const heading = (level: number) =>
        renderToStaticMarkup(
            createElement(
                ENTRY_HEADINGS[`h${level}` as keyof typeof ENTRY_HEADINGS],
                { id: 'fixed' },
                'Fixed',
            ),
        );

    assert.deepEqual(
        [1, 2, 3, 4, 5, 6].map(heading),
        ['h3', 'h3', 'h4', 'h5', 'h6', 'h6'].map((tag) => `<${tag}>Fixed</${tag}>`),
    );
});

test('an entry twin opens with its day and versions, and the index twin lists the entries', () => {
    assert.match(
        docsTwin(corpus.source.getPage(['changelog', 'sdk'])!, corpus),
        /^# Client 0\.9\n\n2026-12-04 · development-finance \(Python\) 0\.9\.0 · @developmentfinance\/client 0\.9\.0\n\nBody\.\n/,
    );
    assert.equal(
        docsTwin(corpus.source.getPage(['changelog'])!, corpus),
        [
            '# Changelog',
            '',
            '- [Client 0.9](https://developmentfinance.org/docs/changelog/sdk.md) (2026-12-04 · development-finance (Python) 0.9.0 · @developmentfinance/client 0.9.0)',
            '- [New](https://developmentfinance.org/docs/changelog/new.md) (2026-12-04): Notes <links>.',
            '- [Old](https://developmentfinance.org/docs/changelog/old.md) (2026-11-27)',
            '',
        ].join('\n'),
    );
    assert.match(
        llmsIndex(corpus),
        /^- \[Old\]\(https:\/\/developmentfinance\.org\/docs\/changelog\/old\.md\)$/m,
    );
});

// The docs pointer refuses a version that loads fewer pages than it has .md
// files (pointer.test.ts), so a page the schema refuses refuses the version.
test('the corpus schema refuses an entry with no date or malformed versions', async (t) => {
    const logged = t.mock.method(console, 'error', () => {});

    for (const [extra, key] of [
        ['', 'date'],
        ['date: "2026-02-30"\n', 'date'],
        ['date: "2026-12-04"\nversions: [{"name": "sdk"}]\n', 'versions'],
        ['date: "2026-12-04"\nversions: [{"name": "sdk", "version": 1.4}]\n', 'versions'],
        [
            'date: "2026-12-04"\nversions: [{"name": "sdk", "version": "1"}, {"name": "sdk", "version": "1"}]\n',
            'versions',
        ],
    ] as const) {
        const dir = corpusWith({
            ...CHANGELOG,
            'changelog/new.md': page(
                `id: "x"\ntitle: "New"\ntemplate: "changelog-entry"\n${extra}`,
            ),
        });
        const opened = await openDocsCorpus(dir);

        assert.equal(opened.source.getPage(['changelog', 'new']), undefined, extra);
        assert.match(
            String(logged.mock.calls.at(-1)?.arguments[1]),
            new RegExp(`changelog/new\\.md": ${key}`),
            extra,
        );
    }
});
