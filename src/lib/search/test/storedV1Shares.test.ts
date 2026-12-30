/**
 * Shares the v1 search page stored: fixtures/stored-v1-shares.json holds the
 * payloads it wrote, the share each reads back as, and the reader a download
 * of each part takes with V2_VERSIONS_ENABLED off and on. These payloads are
 * in dfo-apis for good, so their reading stays as it is.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import type { SearchShare } from '../searchShare.ts';
import { searchShareOf } from '../searchSharePayload.ts';
import { selectShareDownload, shareDownloadReader } from '../shareDownload.ts';

type StoredShare = {
    mode: 'live' | 'snapshot';
    payload: { query: string };
    read: SearchShare;
    downloads: Record<string, unknown>;
};

const stored: Record<string, StoredShare> = JSON.parse(
    readFileSync(new URL('./fixtures/stored-v1-shares.json', import.meta.url), 'utf8'),
);

/** The reader the download route takes for `part` of `share`. */
const decide = (share: SearchShare, part: string, versions: boolean) => {
    const query = new URLSearchParams(part === 'null' ? {} : { part });
    const target = selectShareDownload({ share, query });

    if (target.kind === 'refused') return { reader: 'refused', status: target.status };

    const { kind, ...reader } = shareDownloadReader({ share, target, versions });

    if (kind === 'version') return { reader: kind, ...reader };

    return target.kind === 'snapshot'
        ? { reader: kind, path: target.path, artifactDigest: target.artifactDigest }
        : { reader: kind, path: target.path };
};

for (const [name, { mode, payload, read, downloads }] of Object.entries(stored)) {
    test(`a stored v1 share reads back and downloads: ${name}`, () => {
        const share = searchShareOf({
            id: 'shr_golden',
            kind: 'search',
            mode,
            title: payload.query,
            revision: null,
            slots: [],
            createdAt: '2026-12-16T00:00:00Z',
            payload,
        });

        assert.ok(share);
        assert.deepEqual(share, read);

        for (const [request, reader] of Object.entries(downloads)) {
            const [, versions, part] = /^versions=(\w+) part=(\w+)$/.exec(request) ?? [];

            assert.ok(part);
            assert.deepEqual(decide(share, part, versions === 'true'), reader, request);
        }
    });
}
