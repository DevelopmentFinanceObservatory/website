import assert from 'node:assert/strict';
import test from 'node:test';

import { storedDownload } from '../versionLink.ts';
import { artifact } from './fixtures/dataset-documents.ts';

const stored = [
    artifact({
        artifact_digest: 'sha256:s0',
        rendering: { statistics: 'series' },
    }),
    artifact({
        artifact_digest: 'sha256:f1',
        rendering: { format: 'csv', bundle: false },
    }),
    artifact({
        artifact_digest: 'sha256:b1',
        rendering: { format: 'csv', bundle: true },
    }),
];
const frame = artifact({
    artifact_digest: 'sha256:fr',
    rendering: { format: 'frame' },
});

test('storedDownload picks the bundle, else the first data file, by its stable link', () => {
    assert.deepEqual(storedDownload({ artifacts: stored }), {
        url: '/api/datasets/spec_a1/cv_b2/files/sha256:b1',
        format: 'zip',
        digest: 'sha256:b1',
    });
    assert.deepEqual(storedDownload({ artifacts: stored.slice(0, 2) }), {
        url: '/api/datasets/spec_a1/cv_b2/files/sha256:f1',
        format: 'csv',
        digest: 'sha256:f1',
    });
    assert.equal(storedDownload({ artifacts: stored.slice(0, 1) }), null);
});

test('storedDownload skips the canonical frame', () => {
    assert.equal(storedDownload({ artifacts: [frame, stored[0]] }), null);
    assert.deepEqual(storedDownload({ artifacts: [stored[1], frame, stored[0]] }), {
        url: '/api/datasets/spec_a1/cv_b2/files/sha256:f1',
        format: 'csv',
        digest: 'sha256:f1',
    });
});
