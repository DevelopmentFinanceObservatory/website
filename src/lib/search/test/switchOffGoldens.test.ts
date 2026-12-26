/**
 * With every v2 switch off, the v1 search page writes and reads exactly what
 * the base commit's did: the Studio seed, a share's stored payload and its
 * read-back, an edited search's permalink and the reader a share download
 * takes. fixtures/switch-off-goldens.json holds the base's output
 * (switchOffGoldens.ts says how it was written). A v1 share keeps its
 * reader with V2_SEARCH_ENABLED on too, since the reader follows the stored
 * format alone.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { decodeSearchState } from '../permalink.ts';
import { shareDownloadReader } from '../shareDownload.ts';
import { fixtures } from './fixtures/index.ts';
import { type Decide, GOLDEN_FIXTURES, produce } from './switchOffGoldens.ts';

const golden = JSON.parse(
    readFileSync(new URL('./fixtures/switch-off-goldens.json', import.meta.url), 'utf8'),
);

const decide: Decide = (share, target, versions) => {
    const reader = shareDownloadReader({
        share: share as { identityVersion?: 2 },
        target,
        versions,
    });

    switch (reader.kind) {
        case 'version':
            assert.ok(reader.artifactDigest);
            return {
                reader: 'version',
                specId: reader.specId,
                version: reader.version,
                artifactDigest: reader.artifactDigest,
            };
        case 'snapshot':
            return target.kind === 'snapshot'
                ? { reader: 'snapshot', path: target.path, artifactDigest: target.artifactDigest }
                : assert.fail('a snapshot reader for a live target');
        case 'live':
            return { reader: 'live', path: target.path };
        default:
            return assert.fail(`a v1 share took the ${reader.kind} reader`);
    }
};

for (const searchV2 of ['', 'true']) {
    test(`the v1 page's seeds, shares, permalinks and download readers equal the base's (V2_SEARCH_ENABLED=${searchV2 || 'unset'})`, async () => {
        process.env.V2_SEARCH_ENABLED = searchV2;

        try {
            const produced = await produce(fixtures, decide);

            for (const name of GOLDEN_FIXTURES) {
                // A permalink is deflated, and zlib's bytes differ between
                // Node releases, so it is compared by what it decodes to.
                const { permalink: got, ...rest } = produced[name] as { permalink: string };
                const { permalink: want, ...wanted } = golden[name];

                assert.deepEqual(rest, wanted, name);
                assert.deepEqual(
                    await decodeSearchState(got),
                    await decodeSearchState(want),
                    `${name} permalink`,
                );
            }
        } finally {
            delete process.env.V2_SEARCH_ENABLED;
        }
    });
}
