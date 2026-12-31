import assert from 'node:assert/strict';
import test from 'node:test';

import {
    citeDownloadedVersion,
    parseDownloadPin,
    PIN_UNAVAILABLE,
    VERSION_NOT_KEPT,
} from '../snapshot.ts';
import { THIS_VERSION_WITHDRAWN, WITHDRAWN_TEXT } from '../withdrawn.ts';
import { apisReplies, problemReply, versionFacts } from '../../test/contractBodies.ts';

test('citeDownloadedVersion says a version read that failed for now can be asked again', async () => {
    const cite = (status: number) =>
        citeDownloadedVersion({
            base: 'https://api',
            specId: V2_SPEC,
            contentVersion: V2_CV,
            artifactDigest: `sha256:${CSV_SHA}`,
            mintToken: () => 'token',
            fetchImpl: apisReplies((async () =>
                problemReply(
                    status,
                    status === 429 ? 'capacity_exhausted' : 'not_found',
                )) as unknown as typeof fetch),
        });

    await assert.rejects(cite(429), { message: PIN_UNAVAILABLE });
    await assert.rejects(cite(404), { message: VERSION_NOT_KEPT });
});

for (const [code, message] of [
    ['version_withdrawn', WITHDRAWN_TEXT],
    ['version_replaced', THIS_VERSION_WITHDRAWN],
] as const) {
    test(`citeDownloadedVersion reads a citation refused ${code} as a withdrawal`, async () => {
        const files = {
            csv: {
                href: `${V2_VERSION}/data?format=csv`,
                state: 'stored',
                bytes: 42,
                sha256: CSV_SHA,
            },
        };
        const callers: (string | null)[] = [];

        await assert.rejects(
            citeDownloadedVersion({
                base: 'https://api',
                specId: V2_SPEC,
                contentVersion: V2_CV,
                artifactDigest: `sha256:${CSV_SHA}`,
                mintToken: () => 'token',
                nameCaller: (headers) => headers.set('x-dfo-caller', 'ip:reader'),
                fetchImpl: apisReplies((async (_url: URL, init: RequestInit) => {
                    callers.push(new Headers(init.headers).get('x-dfo-caller'));

                    return init.method === 'POST'
                        ? problemReply(410, code)
                        : Response.json(versionFacts({ id: V2_CV, dataset: V2_SPEC, files }));
                }) as unknown as typeof fetch),
            }),
            { code: 'version_withdrawn', message },
        );
        // The version's facts, then its citation.
        assert.deepEqual(callers, ['ip:reader', 'ip:reader']);
    });
}

const pinBody = (fields: Record<string, unknown>) =>
    JSON.stringify({ specId: 'spec_crs', contentVersion: 'cv_abc', ...fields });

test('parseDownloadPin reads a download-pin body', () => {
    // A page loaded from an earlier image names a definition and no file to keep.
    assert.deepEqual(parseDownloadPin(pinBody({ definition: { a: 1 } })), {
        specId: 'spec_crs',
        contentVersion: 'cv_abc',
        keep: null,
    });
    assert.deepEqual(parseDownloadPin(pinBody({ keep: `sha256:${'c5'.repeat(32)}` })), {
        specId: 'spec_crs',
        contentVersion: 'cv_abc',
        keep: `sha256:${'c5'.repeat(32)}`,
    });
});

for (const [name, text] of [
    ['a non-JSON body', 'nope'],
    ['a malformed spec', pinBody({ specId: '../x' })],
    ...['/', '.', '%', '?', '#'].flatMap((mark) => [
        [`a spec holding "${mark}"`, pinBody({ specId: `spec_a${mark}b` })],
        [`a version holding "${mark}"`, pinBody({ contentVersion: `cv_a${mark}b` })],
    ]),
    ['a keep that is not a sha256 digest', pinBody({ keep: 'sha256:csv' })],
] as const) {
    test(`parseDownloadPin refuses ${name}`, () => {
        assert.equal(parseDownloadPin(text), null);
    });
}

const V2_SPEC = 'spec_0123456789abcdef0123456789abcdef';
const V2_CV = 'cv_0123456789abcdef0123456789abcdef';
const V2_VERSION = `/v2/datasets/${V2_SPEC}/versions/${V2_CV}`;
const CSV_SHA = 'c5'.repeat(32);
