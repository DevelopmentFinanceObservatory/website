/**
 * The docs pointer (source/pointer.ts) over a directory bucket laid out as
 * the publisher writes it: `versions/<version>/corpus.tar.gz` built from the
 * fixture corpus and `current.json` naming it. The clock is a counter, so
 * "older than the check interval" is a step of the test.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
    existsSync,
    mkdirSync,
    mkdtempSync,
    readdirSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { gunzipSync, gzipSync } from 'node:zlib';

import { createElement, Fragment } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import '../../test/serverModules.ts';

import { dirEntries, tarGz, type TarEntry } from './tarball.ts';

const { openDocsCorpus, prepareCorpusWith } = await import('@/lib/docs/source/source');
type DocsCorpus = Awaited<ReturnType<typeof openDocsCorpus>>;
type DocsSourcePage = NonNullable<ReturnType<DocsCorpus['source']['getPage']>>;
type BodyComponents = Parameters<Awaited<ReturnType<DocsSourcePage['data']['load']>>['render']>[0];
const { docsSearchIndex } = await import('@/lib/docs/search/search');
const { openDocsBucket } = await import('@/lib/docs/source/bucket');
const { createDocsPointer, CHECK_INTERVAL_MS } = await import('@/lib/docs/source/pointer');
const { unpackCorpusArchive } = await import('@/lib/docs/source/archive');
const { createDocsCorpusHandler, pointerStatus } = await import('@/lib/docs/source/corpusStatus');

const FIXTURE = path.join(import.meta.dirname, 'fixtures/corpus');
const V1 = '20261203T090000Z-4c73448';
const V2 = '20261204T090000Z-5d84559';

// The archive holds the pages, meta.json files and corpus.json; skill zips
// are served from `files/`.
const fixtureEntries = dirEntries(FIXTURE).filter(({ name }) => /\.(md|json)$/.test(name));

/** The fixture's entries as `version`, with `edit` applied to each. */
const corpusEntries = (version: string, edit: (entry: TarEntry) => TarEntry = (e) => e) =>
    fixtureEntries.map((entry) =>
        edit(
            entry.name === 'corpus.json'
                ? {
                      name: entry.name,
                      data: String(entry.data).replace(V1, version),
                  }
                : entry,
        ),
    );

const withHomeText = (text: string) => (entry: TarEntry) =>
    entry.name === 'index.md' ? { ...entry, data: `${String(entry.data)}\n${text}\n` } : entry;

type Setup = {
    bucketDir: string;
    tmpRoot: string;
    clock: { now: number };
    lines: Record<string, unknown>[];
    opened: string[];
    publish: (
        version: string,
        archive: Buffer,
        options?: { sha256?: string; previous?: string },
    ) => void;
    pointer: ReturnType<typeof createDocsPointer>;
};

type SetupOptions = {
    /** Reads bucket objects in place of the directory bucket. */
    read?: (name: string, maxBytes: number) => Promise<Uint8Array | null>;
    /** Runs on each corpus the pointer opens, before its checks. */
    afterOpen?: (corpus: DocsCorpus) => void;
    /** The pointer's `prepare`. */
    prepare?: (corpus: DocsCorpus) => void | Promise<void>;
};

const setup = (t: test.TestContext, { read, afterOpen, prepare }: SetupOptions = {}): Setup => {
    const root = mkdtempSync(path.join(tmpdir(), 'docs-pointer-test-'));

    t.after(() => rmSync(root, { recursive: true, force: true }));

    const bucketDir = path.join(root, 'bucket');
    const tmpRoot = path.join(root, 'tmp');

    mkdirSync(tmpRoot, { recursive: true });

    const clock = { now: 1_000_000 };
    const lines: Record<string, unknown>[] = [];
    const opened: string[] = [];
    const bucket = openDocsBucket(`file://${bucketDir}`);

    const publish: Setup['publish'] = (version, archive, options = {}) => {
        const archiveName = `versions/${version}/corpus.tar.gz`;

        mkdirSync(path.join(bucketDir, 'versions', version), { recursive: true });
        writeFileSync(path.join(bucketDir, archiveName), archive);
        writeFileSync(
            path.join(bucketDir, 'current.json'),
            JSON.stringify({
                contract_version: 1,
                version,
                archive: archiveName,
                sha256: options.sha256 ?? createHash('sha256').update(archive).digest('hex'),
                files: `versions/${version}/files/`,
                previous: options.previous ?? null,
                published_at: '2026-12-03T09:04:12Z',
            }),
        );
    };

    const pointer = createDocsPointer({
        bucket: read ? { ...bucket, location: 'test', read } : bucket,
        open: (dir) => {
            opened.push(dir);

            return openDocsCorpus(dir).then((corpus) => {
                afterOpen?.(corpus);

                return corpus;
            });
        },
        prepare,
        now: () => clock.now,
        tmpRoot,
        log: (line) => lines.push(line),
    });

    return { bucketDir, tmpRoot, clock, lines, opened, publish, pointer };
};

const homeText = async (pointer: Setup['pointer']) =>
    (await pointer.current()).source.getPage([])?.data.content ?? '';

const refusals = (lines: Record<string, unknown>[]) =>
    lines.filter((line) => line.message === 'docs_corpus_refused');

/**
 * A page renderer for prepareCorpusWith that runs every component: the page's
 * compiled body with `components`, rendered to HTML by React DOM. The site's
 * renderer (prerenderPageBody in DocsShell/pageBody.tsx) is a .tsx module
 * bundled for React Server Components, which `node --test` cannot load.
 */
const reactRenderer =
    (components: BodyComponents = {}) =>
    async (page: DocsSourcePage): Promise<void> => {
        const { body } = await (await page.data.load()).render(components);

        renderToStaticMarkup(createElement(Fragment, null, body));
    };

/** The site's prepare with `renderPage`, and the search index it builds. */
const prepareWith = (renderPage: (page: DocsSourcePage) => Promise<void>) =>
    prepareCorpusWith({
        renderPage,
        index: async (corpus) => {
            await docsSearchIndex(corpus, []);
        },
    });

test('the first request loads the version current.json names, every page compiled', async (t) => {
    const { publish, pointer, lines, opened } = setup(t);

    publish(V1, tarGz(corpusEntries(V1)));

    const corpus = await pointer.current();
    const pages = corpus.source.getPages();

    assert.equal(corpus.version, V1);
    assert.equal(pages.length, fixtureEntries.filter(({ name }) => name.endsWith('.md')).length);
    assert.equal(opened.length, 1);
    assert.deepEqual(
        lines.map(({ message, version, severity }) => ({ message, version, severity })),
        [{ message: 'docs_corpus_loaded', version: V1, severity: 'INFO' }],
    );
});

// fixtures/producer/regenerate.py builds it with dfo-docs: a home, two guide
// pages, a tech-blog whose one essay is a draft, and a roadmap with one empty
// track.
const PRODUCER_ARCHIVE = readFileSync(
    path.join(import.meta.dirname, 'fixtures/producer/corpus.tar.gz'),
);

const producerVersion = async (t: test.TestContext): Promise<string> => {
    const unpacked = mkdtempSync(path.join(tmpdir(), 'docs-producer-test-'));

    t.after(() => rmSync(unpacked, { recursive: true, force: true }));
    await unpackCorpusArchive(PRODUCER_ARCHIVE, unpacked);

    return JSON.parse(readFileSync(path.join(unpacked, 'corpus.json'), 'utf8')).version;
};

test('an archive the dfo-docs publisher built loads, its draft-only blog held back', async (t) => {
    const version = await producerVersion(t);
    const rendered: string[] = [];
    const render = reactRenderer();
    const { publish, pointer, lines } = setup(t, {
        prepare: prepareWith(async (page) => {
            await render(page);
            rendered.push(page.url);
        }),
    });

    publish(version, PRODUCER_ARCHIVE);
    await pointer.check();

    assert.deepEqual(refusals(lines), []);
    assert.deepEqual(rendered.sort(), ['/docs', '/docs/guide/next', '/docs/guide/start']);

    const corpus = await pointer.current();

    assert.equal(corpus.version, version);
    assert.deepEqual(
        corpus.source
            .getPages()
            .map((page) => page.url)
            .sort(),
        ['/docs', '/docs/guide/next', '/docs/guide/start'],
    );
    assert.deepEqual(corpus.roadmap, {
        tracks: [{ id: 'data', label: 'Data', categories: [], entries: [] }],
    });
});

test('an unchanged pointer keeps the live corpus and opens nothing', async (t) => {
    const { publish, pointer, clock, opened } = setup(t);

    publish(V1, tarGz(corpusEntries(V1)));

    const first = await pointer.current();

    clock.now += CHECK_INTERVAL_MS;
    assert.equal(await pointer.current(), first);
    await pointer.check();
    assert.equal(await pointer.current(), first);
    assert.equal(opened.length, 1);
});

test('a new version is served after one check interval, and the old directory goes', async (t) => {
    const { publish, pointer, clock, opened } = setup(t);

    publish(V1, tarGz(corpusEntries(V1)));
    await pointer.current();
    publish(V2, tarGz(corpusEntries(V2, withHomeText('Text of the second version.'))));

    // Inside the interval a request reads no pointer.
    clock.now += CHECK_INTERVAL_MS - 1;
    assert.equal((await pointer.current()).version, V1);
    assert.equal(opened.length, 1);

    // The request that finds the pointer stale is answered from the live
    // version while the check it starts runs beside it.
    clock.now += 1;
    assert.equal((await pointer.current()).version, V1);
    await pointer.check();

    assert.equal((await pointer.current()).version, V2);
    assert.match(await homeText(pointer), /Text of the second version\./);
    assert.equal(existsSync(opened[0] ?? ''), false);
    assert.equal(existsSync(opened[1] ?? ''), true);
});

test('a version that fails its checks leaves the live one serving and logs the alert line', async (t) => {
    const good = tarGz(corpusEntries(V2));
    const cases: [string, (publish: Setup['publish']) => void][] = [
        ['not gzip', (publish) => publish(V2, Buffer.from('not an archive'))],
        [
            'a truncated tar',
            (publish) => publish(V2, tarGz(corpusEntries(V2)).subarray(0, good.length - 40)),
        ],
        [
            'a SHA-256 the archive does not match',
            (publish) => publish(V2, good, { sha256: '0'.repeat(64) }),
        ],
        [
            'a corpus.json for another version',
            (publish) => publish(V2, tarGz(corpusEntries('20261205T090000Z-6e95660'))),
        ],
        [
            'another contract version',
            (publish) =>
                publish(
                    V2,
                    tarGz(
                        corpusEntries(V2, (entry) =>
                            entry.name === 'corpus.json'
                                ? {
                                      ...entry,
                                      data: String(entry.data).replace(
                                          '"contract_version": 1',
                                          '"contract_version": 2',
                                      ),
                                  }
                                : entry,
                        ),
                    ),
                ),
        ],
    ];

    for (const [label, publishBad] of cases) {
        await t.test(label, async (t) => {
            const { publish, pointer, clock, lines, tmpRoot } = setup(t);

            publish(V1, tarGz(corpusEntries(V1)));

            const live = await pointer.current();

            publishBad(publish);
            clock.now += CHECK_INTERVAL_MS;
            await pointer.check();

            assert.equal(await pointer.current(), live);
            assert.deepEqual(
                refusals(lines).map(({ severity, stage, version, live_version }) => ({
                    severity,
                    stage,
                    version,
                    live_version,
                })),
                [{ severity: 'ERROR', stage: 'version', version: V2, live_version: V1 }],
            );
            // The refused version's directory is gone; the live one's stays.
            assert.equal(readdirSync(tmpRoot).length, 1);
        });
    }
});

test('the page count must match the .md count', async (t) => {
    // local-md drops a page whose front matter fails the schema and logs one
    // line, so the corpus opens with one page fewer.
    const { publish, pointer, clock, lines } = setup(t);

    publish(V1, tarGz(corpusEntries(V1)));
    await pointer.current();
    publish(
        V2,
        tarGz(
            corpusEntries(V2, (entry) =>
                entry.name === 'build/share.md'
                    ? { ...entry, data: String(entry.data).replace(/^id: .*$/m, '') }
                    : entry,
            ),
        ),
    );
    clock.now += CHECK_INTERVAL_MS;
    t.mock.method(console, 'error', () => undefined);
    await pointer.check();

    assert.match(String(refusals(lines)[0]?.reason), /^\d+ of \d+ \.md files loaded as pages$/);
});

test('a roadmap that breaks its schema refuses the version; one without a roadmap loads', async (t) => {
    const { publish, pointer, clock, lines } = setup(t);

    publish(V1, tarGz(corpusEntries(V1)));
    assert.deepEqual(
        (await pointer.current()).roadmap?.tracks.map((track) => track.id),
        ['data', 'platform', 'ai-tools'],
    );
    publish(
        V2,
        tarGz(
            corpusEntries(V2, (entry) =>
                entry.name === 'roadmap/data.json'
                    ? {
                          ...entry,
                          data: String(entry.data).replace('"track": "data"', '"track": "other"'),
                      }
                    : entry,
            ),
        ),
    );
    clock.now += CHECK_INTERVAL_MS;
    await pointer.check();

    assert.equal((await pointer.current()).version, V1);
    assert.equal(refusals(lines)[0]?.reason, 'roadmap/data.json holds track other');

    const V3 = '20261205T090000Z-6e9566a';

    publish(V3, tarGz(corpusEntries(V3).filter(({ name }) => !name.startsWith('roadmap'))));
    clock.now += CHECK_INTERVAL_MS;
    await pointer.check();

    const current = await pointer.current();

    assert.equal(current.version, V3);
    assert.equal(current.roadmap, null);
});

test('a page that fails to compile refuses the version', async (t) => {
    const { publish, pointer, clock, lines } = setup(t, {
        afterOpen: (corpus) => {
            const page = corpus.source.getPage(['build', 'share']);

            if (corpus.version === V2 && page) {
                page.data.load = () => Promise.reject(new Error('compile failed'));
            }
        },
    });

    publish(V1, tarGz(corpusEntries(V1)));
    await pointer.current();
    publish(V2, tarGz(corpusEntries(V2)));
    clock.now += CHECK_INTERVAL_MS;
    await pointer.check();

    assert.equal((await pointer.current()).version, V1);
    assert.equal(refusals(lines)[0]?.reason, 'compile failed');
});

test('a page whose component throws refuses the version', async (t) => {
    const fine = reactRenderer();
    const broken = reactRenderer({
        'docs-callout': () => {
            throw new Error('callout threw');
        },
    });
    const { publish, pointer, clock, lines } = setup(t, {
        prepare: prepareWith((page) =>
            (page.url.startsWith('/docs/start') && version === V2 ? broken : fine)(page),
        ),
    });
    let version = V1;

    publish(V1, tarGz(corpusEntries(V1)));
    await pointer.current();
    version = V2;
    publish(V2, tarGz(corpusEntries(V2)));
    clock.now += CHECK_INTERVAL_MS;
    await pointer.check();

    assert.equal((await pointer.current()).version, V1);
    assert.equal(refusals(lines)[0]?.reason, 'start/get-data.md did not render: callout threw');
});

test('a held draft page that fails to compile refuses the version', async (t) => {
    const version = await producerVersion(t);
    const { publish, pointer, lines } = setup(t, {
        afterOpen: (corpus) => {
            for (const page of corpus.parsedPages) {
                if (page.path === 'tech-blog/first.md') {
                    page.load = () => Promise.reject(new Error('draft compile failed'));
                }
            }
        },
    });

    publish(version, PRODUCER_ARCHIVE);
    await pointer.check();

    assert.equal(refusals(lines)[0]?.reason, 'draft compile failed');
});

test('a fresh instance whose pointer names a refused version serves the previous one', async (t) => {
    const { publish, pointer, lines } = setup(t);

    // V1's archive stays in the bucket when V2 is published over it.
    publish(V1, tarGz(corpusEntries(V1)));
    publish(V2, tarGz(corpusEntries(V2)), { sha256: '0'.repeat(64), previous: V1 });

    assert.equal((await pointer.current()).version, V1);
    assert.deepEqual(
        lines.map(({ message, stage, version, fallback }) => ({
            message,
            stage,
            version,
            fallback,
        })),
        [
            { message: 'docs_corpus_refused', stage: 'version', version: V2, fallback: undefined },
            { message: 'docs_corpus_loaded', stage: undefined, version: V1, fallback: true },
        ],
    );
});

test('with no live version, a failed check is not repeated within the interval', async (t) => {
    const reads: string[] = [];
    let dir = '';
    const { publish, pointer, clock, bucketDir } = setup(t, {
        read: (name, max) => {
            reads.push(name);

            return openDocsBucket(`file://${dir}`).read(name, max);
        },
    });

    dir = bucketDir;
    publish(V1, tarGz(corpusEntries(V1)), { sha256: '0'.repeat(64) });

    await assert.rejects(pointer.current());
    assert.equal(reads.length, 2);

    // Requests inside the interval fail at once and read nothing.
    clock.now += CHECK_INTERVAL_MS - 1;
    await assert.rejects(pointer.current());
    assert.equal(reads.length, 2);

    // After it, a request checks again and loads the repaired pointer.
    publish(V1, tarGz(corpusEntries(V1)));
    clock.now += 1;
    assert.equal((await pointer.current()).version, V1);
});

test('a refused archive is not downloaded again, and each check logs its refusal until the pointer names another', async (t) => {
    const archiveReads: number[] = [];
    let dir = '';
    const { publish, pointer, clock, bucketDir, lines } = setup(t, {
        read: (name, max) => {
            if (name.endsWith('.tar.gz')) {
                archiveReads.push(clock.now);
            }

            return openDocsBucket(`file://${dir}`).read(name, max);
        },
    });

    dir = bucketDir;
    publish(V1, tarGz(corpusEntries(V1)));
    await pointer.current();
    publish(V2, tarGz(corpusEntries(V2)), { sha256: '0'.repeat(64) });

    for (let interval = 0; interval < 5; interval += 1) {
        clock.now += CHECK_INTERVAL_MS;
        await pointer.check();
    }

    // V1's archive, then V2's once.
    assert.equal(archiveReads.length, 2);
    assert.deepEqual(
        refusals(lines).map(({ stage, version, live_version, reason }) => ({
            stage,
            version,
            live_version,
            reason,
        })),
        Array.from({ length: 5 }, () => ({
            stage: 'version',
            version: V2,
            live_version: V1,
            reason: refusals(lines)[0]?.reason,
        })),
    );
    assert.match(String(refusals(lines)[0]?.reason), /SHA-256/);

    publish(V2, tarGz(corpusEntries(V2)));
    clock.now += CHECK_INTERVAL_MS;
    await pointer.check();
    clock.now += CHECK_INTERVAL_MS;
    await pointer.check();
    assert.equal((await pointer.current()).version, V2);
    assert.equal(refusals(lines).length, 5);
});

/** GET /api/docs/corpus over `pointer`: its status code and body. */
const probe = async (pointer: Setup['pointer']) => {
    const response = await createDocsCorpusHandler(() => pointerStatus(pointer))();

    return {
        status: response.status,
        cache: response.headers.get('cache-control'),
        body: (await response.json()) as Record<string, unknown>,
    };
};

test('the corpus probe awaits a due check, so a new version is live before it answers', async (t) => {
    const { publish, pointer, clock } = setup(t);

    publish(V1, tarGz(corpusEntries(V1)));
    assert.deepEqual(await probe(pointer), {
        status: 200,
        cache: 'no-store',
        body: { live_version: V1, pointer_version: V1, fallback: false },
    });

    publish(V2, tarGz(corpusEntries(V2)));
    clock.now += CHECK_INTERVAL_MS;

    assert.deepEqual((await probe(pointer)).body, {
        live_version: V2,
        pointer_version: V2,
        fallback: false,
    });
});

test('the corpus probe reads nothing from the bucket inside the check interval', async (t) => {
    let reads = 0;
    let dir = '';
    const { publish, pointer, clock, bucketDir } = setup(t, {
        read: (name, max) => {
            reads += 1;

            return openDocsBucket(`file://${dir}`).read(name, max);
        },
    });

    dir = bucketDir;
    publish(V1, tarGz(corpusEntries(V1)));
    await probe(pointer);

    const afterLoad = reads;

    publish(V2, tarGz(corpusEntries(V2)));
    clock.now += CHECK_INTERVAL_MS - 1;

    for (let call = 0; call < 3; call += 1) {
        assert.equal((await probe(pointer)).body.live_version, V1);
    }

    assert.equal(reads, afterLoad);
});

test('the corpus probe answers 503 while current.json names a refused version, logging it at each due call', async (t) => {
    const { publish, pointer, clock, lines } = setup(t);

    publish(V1, tarGz(corpusEntries(V1)));
    await probe(pointer);
    publish(V2, tarGz(corpusEntries(V2)), { sha256: '0'.repeat(64) });

    for (const expected of [1, 2]) {
        clock.now += CHECK_INTERVAL_MS;
        assert.deepEqual(await probe(pointer), {
            status: 503,
            cache: 'no-store',
            body: { live_version: V1, pointer_version: V2, fallback: true },
        });
        assert.equal(refusals(lines).length, expected);
    }

    // Inside the interval: the same answer, and no new line.
    assert.equal((await probe(pointer)).status, 503);
    assert.equal(refusals(lines).length, 2);

    publish(V2, tarGz(corpusEntries(V2)));
    clock.now += CHECK_INTERVAL_MS;
    assert.equal((await probe(pointer)).status, 200);
});

test('a failure to read the archive does not refuse its version', async (t) => {
    let down = true;
    let dir = '';
    const { publish, pointer, clock, bucketDir } = setup(t, {
        read: (name, max) =>
            down && name.endsWith('.tar.gz')
                ? Promise.reject(new Error('connect ETIMEDOUT'))
                : openDocsBucket(`file://${dir}`).read(name, max),
    });

    dir = bucketDir;
    publish(V1, tarGz(corpusEntries(V1)));
    await assert.rejects(pointer.current());

    down = false;
    clock.now += CHECK_INTERVAL_MS;
    assert.equal((await pointer.current()).version, V1);
});

test('a pointer that departs from the contract layout is refused', async (t) => {
    const archive = tarGz(corpusEntries(V1));
    const sha256 = createHash('sha256').update(archive).digest('hex');
    const pointers: Record<string, Record<string, unknown>> = {
        'a version outside the contract format': {
            version: '..',
            archive: 'versions/../corpus.tar.gz',
        },
        'an archive that is not the version': { archive: `versions/${V2}/corpus.tar.gz` },
        'files above the version': { files: 'versions/' },
        'files without the closing slash': { files: `versions/${V1}/files` },
    };

    for (const [label, change] of Object.entries(pointers)) {
        await t.test(label, async (t) => {
            const { bucketDir, pointer, lines } = setup(t);

            mkdirSync(path.join(bucketDir, 'versions', V1), { recursive: true });
            writeFileSync(path.join(bucketDir, `versions/${V1}/corpus.tar.gz`), archive);
            writeFileSync(
                path.join(bucketDir, 'current.json'),
                JSON.stringify({
                    contract_version: 1,
                    version: V1,
                    archive: `versions/${V1}/corpus.tar.gz`,
                    sha256,
                    files: `versions/${V1}/files/`,
                    previous: null,
                    ...change,
                }),
            );

            await assert.rejects(pointer.current());
            assert.equal(refusals(lines)[0]?.stage, 'pointer');
        });
    }
});

test('the pointer and the archive are read up to a size cap', async (t) => {
    const { bucketDir, pointer, lines } = setup(t);

    mkdirSync(bucketDir, { recursive: true });
    writeFileSync(path.join(bucketDir, 'current.json'), ' '.repeat(64 * 1024));

    await assert.rejects(pointer.current());
    assert.equal(refusals(lines)[0]?.stage, 'pointer');

    const bucket = openDocsBucket(`file://${bucketDir}`);

    writeFileSync(path.join(bucketDir, 'big'), Buffer.alloc(1024));
    await assert.rejects(bucket.read('big', 1023), { name: 'ObjectTooLargeError' });
    assert.equal((await bucket.read('big', 1024))?.length, 1024);
});

test('the previous version is checked against previous_sha256 when the pointer carries one', async (t) => {
    const { publish, pointer, bucketDir } = setup(t);

    publish(V1, tarGz(corpusEntries(V1)));
    publish(V2, tarGz(corpusEntries(V2)), { sha256: '0'.repeat(64), previous: V1 });

    const file = path.join(bucketDir, 'current.json');
    const written = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;

    writeFileSync(file, JSON.stringify({ ...written, previous_sha256: '1'.repeat(64) }));

    await assert.rejects(pointer.current());
});

test('an unreachable bucket keeps the live version serving', async (t) => {
    let down = false;
    let dir = '';
    const { publish, pointer, clock, lines, bucketDir } = setup(t, {
        read: (name, max) =>
            down
                ? Promise.reject(new Error('connect ETIMEDOUT'))
                : openDocsBucket(`file://${dir}`).read(name, max),
    });

    dir = bucketDir;
    publish(V1, tarGz(corpusEntries(V1)));

    const live = await pointer.current();

    down = true;
    clock.now += CHECK_INTERVAL_MS;
    await pointer.check();

    assert.equal(await pointer.current(), live);
    assert.deepEqual(
        refusals(lines).map(({ stage, version, reason }) => ({ stage, version, reason })),
        [{ stage: 'pointer', version: null, reason: 'connect ETIMEDOUT' }],
    );
});

test('with no live version and no pointer, a request fails', async (t) => {
    const { pointer, lines } = setup(t);

    await assert.rejects(pointer.current());
    assert.equal(refusals(lines)[0]?.stage, 'pointer');
});

test('concurrent requests share one check and one load', async (t) => {
    let reads = 0;
    let dir = '';
    const { publish, pointer, clock, opened, bucketDir } = setup(t, {
        read: (name, max) => {
            reads += name === 'current.json' ? 1 : 0;

            return openDocsBucket(`file://${dir}`).read(name, max);
        },
    });

    dir = bucketDir;
    publish(V1, tarGz(corpusEntries(V1)));

    const cold = await Promise.all(Array.from({ length: 10 }, () => pointer.current()));

    assert.equal(new Set(cold).size, 1);
    assert.equal(opened.length, 1);
    assert.equal(reads, 1);

    publish(V2, tarGz(corpusEntries(V2)));
    clock.now += CHECK_INTERVAL_MS;

    const stale = await Promise.all(Array.from({ length: 10 }, () => pointer.current()));

    assert.equal(new Set(stale).size, 1);
    await pointer.check();
    assert.equal((await pointer.current()).version, V2);
    assert.equal(opened.length, 2);
    assert.equal(reads, 2);
});

const pax = (record: string): string => {
    const body = ` ${record}\n`;
    let length = body.length + 1;

    while (`${length}${body}`.length !== length) {
        length = `${length}${body}`.length;
    }

    return `${length}${body}`;
};

const manyEntries = (count: number): TarEntry[] =>
    Array.from({ length: count }, (_, index) => ({ name: `d${index % 50}/f${index}.md` }));

test('the archive reader refuses what is not a plain file tree of bounded size', async (t) => {
    const dir = mkdtempSync(path.join(tmpdir(), 'docs-archive-test-'));

    t.after(() => rmSync(dir, { recursive: true, force: true }));

    const refused: [string, TarEntry[]][] = [
        ['a parent path', [{ name: '../outside.md', data: 'x' }]],
        ['an absolute path', [{ name: '/etc/outside.md', data: 'x' }]],
        ['a symlink', [{ name: 'link.md', type: '2' }]],
        ['a hard link', [{ name: 'hard.md', type: '1' }]],
        ['a backslash', [{ name: '..\\x.md' }]],
        ['a directory named as a file', [{ name: 'd/' }]],
        [
            'a NUL that normalising would hide',
            [{ name: 'x', type: 'x', data: pax('path=a\0../../b') }, { name: 'ok.md' }],
        ],
        [
            'a PAX record longer than its data',
            [{ name: 'x', type: 'x', data: '999 path=z\n' }, { name: 'ok.md' }],
        ],
        [
            'a PAX record with no newline',
            [{ name: 'x', type: 'x', data: '11 path=zzz' }, { name: 'ok.md' }],
        ],
        ['a PAX size', [{ name: 'x', type: 'x', data: pax('size=99999') }, { name: 'ok.md' }]],
        ['a name record with no entry', [{ name: 'x', type: 'L', data: 'a.md\0' }]],
        ['a file twice', [{ name: 'a.md' }, { name: './a.md' }]],
        ['a file that is also a directory', [{ name: 'a' }, { name: 'a/b.md' }]],
        ['more entries than the limit', manyEntries(3001)],
        ['a file over the size limit', [{ name: 'big.md', data: Buffer.alloc(1024 * 1024 + 1) }]],
    ];

    for (const [label, entries] of refused) {
        await assert.rejects(
            unpackCorpusArchive(tarGz(entries), mkdtempSync(path.join(dir, 'v-'))),
            { name: 'CorpusArchiveError' },
            label,
        );
    }

    await assert.rejects(
        unpackCorpusArchive(
            gzipSync(
                Buffer.concat([
                    gunzipSync(tarGz([{ name: 'a.md' }])),
                    gunzipSync(tarGz([{ name: 'b.md' }])),
                ]),
            ),
            mkdtempSync(path.join(dir, 'v-')),
        ),
        { name: 'CorpusArchiveError' },
        'data after the end marker',
    );
    // Twenty-one files of 1 MiB each stay under the file limit and run past
    // the unpacked-bytes limit together.
    await assert.rejects(
        unpackCorpusArchive(
            tarGz(
                Array.from({ length: 21 }, (_, i) => ({
                    name: `f${i}.md`,
                    data: Buffer.alloc(1024 * 1024),
                })),
            ),
            mkdtempSync(path.join(dir, 'v-')),
        ),
        { name: 'CorpusArchiveError' },
        'more unpacked bytes than the limit',
    );

    assert.deepEqual(await unpackCorpusArchive(tarGz([{ name: './a/b.md', data: 'x' }]), dir), [
        'a/b.md',
    ]);
});
