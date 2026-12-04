/**
 * A running site reading a directory bucket (`DOCS_BUCKET=file://<dir>`)
 * serves a new corpus version within one check interval of `current.json`
 * naming it, with no restart, and keeps serving it when the next pointer
 * names a version whose archive fails its SHA-256. The site logs a
 * `docs_corpus_refused` line for that version, which the server's log shows.
 *
 * It writes versions into the bucket and moves its pointer, so it runs only
 * when DOCS_E2E_BUCKET_DIR names the directory the site reads, and it puts
 * the original pointer back and removes the versions it wrote at the end. It waits up to two check intervals,
 * about two and a half minutes.
 *
 *   DOCS_E2E_BASE_URL=http://localhost:3000 DOCS_E2E_BUCKET_DIR=/tmp/docs-bucket pnpm test:docs
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';

import { unpackCorpusArchive } from '../../src/lib/docs/source/archive.ts';
import { dirEntries, tarGz } from '../../src/lib/docs/test/tarball.ts';

const BASE = process.env.DOCS_E2E_BASE_URL;
const BUCKET = process.env.DOCS_E2E_BUCKET_DIR;

// The site's check interval (CHECK_INTERVAL_MS) plus the time to load a
// version of about a hundred pages.
const WAIT_MS = 75_000;

const homeTwin = async () => (await fetch(new URL('/docs.md', BASE))).text();

const publish = (bucket: string, version: string, archive: Buffer, sha256?: string) => {
    const archiveName = `versions/${version}/corpus.tar.gz`;

    mkdirSync(path.join(bucket, 'versions', version), { recursive: true });
    writeFileSync(path.join(bucket, archiveName), archive);
    writeFileSync(
        path.join(bucket, 'current.json'),
        `${JSON.stringify(
            {
                contract_version: 1,
                version,
                archive: archiveName,
                sha256: sha256 ?? createHash('sha256').update(archive).digest('hex'),
                files: `versions/${version}/files/`,
                previous: null,
                published_at: new Date().toISOString().replace(/\.\d+Z$/, 'Z'),
            },
            null,
            2,
        )}\n`,
    );
};

test('a repointed version is served within one check interval', { skip: !BUCKET }, async (t) => {
    assert.ok(BASE && BUCKET, 'Set DOCS_E2E_BASE_URL and DOCS_E2E_BUCKET_DIR');

    const pointerFile = path.join(BUCKET, 'current.json');
    const original = readFileSync(pointerFile);
    const live = JSON.parse(original.toString('utf8')) as { version: string; archive: string };
    const work = mkdtempSync(path.join(tmpdir(), 'docs-repoint-'));
    const stamp = Date.now();
    // A version in the contract's format, with the short hash made from the
    // run's start so each run names its own.
    const stamped = new Date(stamp).toISOString().replace(/[-:]|\.\d+/g, '');
    const hash = (stamp % 0x10000000).toString(16).padStart(7, '0');
    const version = `${stamped}-${hash}`;
    const corrupt = `${stamped}-${((stamp + 1) % 0x10000000).toString(16).padStart(7, '0')}`;

    t.after(() => {
        writeFileSync(pointerFile, original);
        rmSync(work, { recursive: true, force: true });

        for (const written of [version, corrupt]) {
            rmSync(path.join(BUCKET, 'versions', written), { recursive: true, force: true });
        }
    });

    await unpackCorpusArchive(readFileSync(path.join(BUCKET, live.archive)), work);

    const marker = `Repointed corpus ${stamp}.`;
    const entries = dirEntries(work).map((entry) => {
        if (entry.name === 'index.md') {
            return { ...entry, data: `${String(entry.data)}\n${marker}\n` };
        }

        return entry.name === 'corpus.json'
            ? { ...entry, data: String(entry.data).replace(live.version, version) }
            : entry;
    });

    assert.doesNotMatch(await homeTwin(), new RegExp(marker));
    publish(BUCKET, version, tarGz(entries));

    const until = Date.now() + WAIT_MS;
    let text = '';

    while (Date.now() < until && !text.includes(marker)) {
        await sleep(3_000);
        text = await homeTwin();
    }

    assert.match(text, new RegExp(marker), `no new text within ${WAIT_MS / 1000} s`);

    // A version whose archive fails its SHA-256 leaves the repointed one serving.
    // The site checks inside requests, so the wait keeps asking.
    publish(BUCKET, corrupt, tarGz(entries), '0'.repeat(64));

    const end = Date.now() + WAIT_MS;

    while (Date.now() < end) {
        await sleep(3_000);
        assert.match(await homeTwin(), new RegExp(marker));
    }
});
