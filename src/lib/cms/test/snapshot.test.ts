/**
 * `snapshot.ts`: the snapshot a build writes, which fails the build when it
 * cannot hold a copy that passes.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { DOCUMENT_IDS, documentsOf } from '../content.ts';
import { snapshotOf } from '../snapshot.ts';

const COPY_FILE = fileURLToPath(new URL('fixtures/copy.ndjson', import.meta.url));
const FILE = documentsOf(readFileSync(COPY_FILE, 'utf8')) as Record<string, unknown>[];
// The copy file's documents, then its items: the publications.
const SINGLETONS = FILE.slice(0, DOCUMENT_IDS.length);
const ITEMS = FILE.slice(DOCUMENT_IDS.length);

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
    // The Publications page needs one publication.
    await assert.rejects(snapshotOf(SANITY, answering(200, { result: SINGLETONS })));
});

test('a snapshot holds every funder that passes, and leaves out and logs a refused one', async () => {
    const funder = (fields: Record<string, unknown> = {}) => ({
        _id: 'partner-a',
        _type: 'partner',
        name: 'A',
        logo: {
            _type: 'image',
            asset: { _ref: 'image-f1d2d2f924e986ac86fdf7b36c94bcdf32beec15-960x240-png' },
        },
        href: 'https://a.example.org/',
        order: 1,
        ...fields,
    });

    assert.deepEqual(
        documentsOf(await snapshotOf(SANITY, answering(200, { result: [...FILE, funder()] }))),
        [...SINGLETONS, funder(), ...ITEMS],
    );
    const warned: string[] = [];

    assert.deepEqual(
        documentsOf(
            await snapshotOf(
                SANITY,
                answering(200, { result: [...FILE, funder({ name: '' })] }),
                (line) => warned.push(line),
            ),
        ),
        FILE,
    );
    assert.deepEqual(warned, ['cms: partner partner-a is refused at name (missing), left out']);
});
