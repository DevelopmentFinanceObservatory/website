/**
 * `snapshot.ts`: the snapshot a build writes, which fails the build when it
 * cannot hold a copy that passes.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { documentsOf } from '../content.ts';
import { snapshotOf } from '../snapshot.ts';

const COPY_FILE = fileURLToPath(new URL('fixtures/copy.ndjson', import.meta.url));
const FILE = documentsOf(readFileSync(COPY_FILE, 'utf8')) as Record<string, unknown>[];

const SANITY = { sanity: { projectId: 'abc123', dataset: 'development' } };

const answering =
    (status: number, body: unknown): typeof fetch =>
    async () =>
        new Response(JSON.stringify(body), { status });

test('a snapshot holds each document as the copy file or Sanity has it', async () => {
    assert.deepEqual(documentsOf(await snapshotOf({ file: COPY_FILE })), FILE);

    const read = FILE.map((document) => ({ ...document, _rev: `${String(document._id)}-7` }));

    assert.deepEqual(documentsOf(await snapshotOf(SANITY, answering(200, { result: read }))), read);
});

test('no snapshot without a setting, a good answer, and every document passing', async () => {
    const refused = FILE.map((document) =>
        document._id === 'homePage' ? { ...document, hero: { lines: [] } } : document,
    );

    await assert.rejects(snapshotOf(null));
    await assert.rejects(snapshotOf(SANITY, answering(503, { error: 'down' })));
    await assert.rejects(snapshotOf(SANITY, answering(200, { result: null })));
    await assert.rejects(snapshotOf(SANITY, answering(200, { result: FILE.slice(1) })));
    await assert.rejects(snapshotOf(SANITY, answering(200, { result: refused })));
});
