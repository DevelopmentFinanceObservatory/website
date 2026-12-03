/**
 * The docs pointer (source/pointer.ts) over a directory bucket laid out as
 * the publisher writes it: `versions/<version>/corpus.tar.gz` built from the
 * fixture corpus and `current.json` naming it. The clock is a counter, so
 * "older than the check interval" is a step of the test.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

import '../../test/serverModules.ts';

import { dirEntries, tarGz, type TarEntry } from './tarball.ts';

const { openDocsCorpus } = await import('@/lib/docs/source/source');
type DocsCorpus = Awaited<ReturnType<typeof openDocsCorpus>>;
const { openDocsBucket } = await import('@/lib/docs/source/bucket');
const { createDocsPointer, CHECK_INTERVAL_MS } = await import('@/lib/docs/source/pointer');
const { unpackCorpusArchive } = await import('@/lib/docs/source/archive');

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
    read?: (name: string) => Promise<Uint8Array | null>;
    /** Runs on each corpus the pointer opens, before its checks. */
    afterOpen?: (corpus: DocsCorpus) => void;
    /** The pointer's `prepare`. */
    prepare?: (corpus: DocsCorpus) => void;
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

test('a page that fails to render refuses the version', async (t) => {
    const { publish, pointer, clock, lines } = setup(t, {
        prepare: (corpus) => {
            if (corpus.version === V2) {
                throw new Error('render failed');
            }
        },
    });

    publish(V1, tarGz(corpusEntries(V1)));
    await pointer.current();
    publish(V2, tarGz(corpusEntries(V2)));
    clock.now += CHECK_INTERVAL_MS;
    await pointer.check();

    assert.equal((await pointer.current()).version, V1);
    assert.equal(refusals(lines)[0]?.reason, 'render failed');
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
        read: (name) => {
            reads.push(name);

            return openDocsBucket(`file://${dir}`).read(name);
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

test('a refused archive is not downloaded again within the interval', async (t) => {
    const archiveReads: number[] = [];
    let dir = '';
    const { publish, pointer, clock, bucketDir, lines } = setup(t, {
        read: (name) => {
            if (name.endsWith('.tar.gz')) {
                archiveReads.push(clock.now);
            }

            return openDocsBucket(`file://${dir}`).read(name);
        },
    });

    dir = bucketDir;
    publish(V1, tarGz(corpusEntries(V1)));
    await pointer.current();
    publish(V2, tarGz(corpusEntries(V2)), { sha256: '0'.repeat(64) });
    clock.now += CHECK_INTERVAL_MS;
    await pointer.check();
    clock.now += CHECK_INTERVAL_MS - 1;
    await pointer.check();

    assert.equal(archiveReads.length, 2);
    assert.equal(refusals(lines).length, 1);

    clock.now += 1;
    await pointer.check();
    assert.equal(archiveReads.length, 3);
    assert.equal(refusals(lines).length, 2);
});

test('an unreachable bucket keeps the live version serving', async (t) => {
    let down = false;
    let dir = '';
    const { publish, pointer, clock, lines, bucketDir } = setup(t, {
        read: (name) =>
            down
                ? Promise.reject(new Error('connect ETIMEDOUT'))
                : openDocsBucket(`file://${dir}`).read(name),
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
        read: (name) => {
            reads += name === 'current.json' ? 1 : 0;

            return openDocsBucket(`file://${dir}`).read(name);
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

test('the archive reader refuses entries outside the corpus and non-files', async (t) => {
    const dir = mkdtempSync(path.join(tmpdir(), 'docs-archive-test-'));

    t.after(() => rmSync(dir, { recursive: true, force: true }));

    for (const entry of [
        { name: '../outside.md', data: 'x' },
        { name: '/etc/outside.md', data: 'x' },
        { name: 'link.md', type: '2' },
        { name: 'hard.md', type: '1' },
    ]) {
        assert.throws(() => unpackCorpusArchive(tarGz([entry]), dir), entry.name);
    }

    assert.deepEqual(unpackCorpusArchive(tarGz([{ name: './a/b.md', data: 'x' }]), dir), [
        'a/b.md',
    ]);
});
