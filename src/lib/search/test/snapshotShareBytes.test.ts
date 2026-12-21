/**
 * A snapshot share saved on the `/v2` version path, reopened on every
 * download path: V2_VERSIONS_ENABLED on (routes 10 and 11), off (the v1
 * version door), and the previous website release, which reads the stored
 * row without its `version`. Each path must serve the bytes whose SHA-256 is
 * the digest the share stored, before and after the version's bundle is
 * written. A row saved on the v1 path keeps the v1 door with the setting on.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';

import type { ShareRecord } from '../../chat/apisShares.ts';
import {
    selectShareDownload,
    serveVersionDownload,
    shareDownloadReader,
    sharedSnapshotFile,
    versionSnapshot,
} from '../shareDownload.ts';
import { searchShareOf, searchSharePayload } from '../searchSharePayload.ts';
import type { SearchSharePart } from '../searchShareRequest.ts';
import { captureShareSnapshot } from '../snapshot.ts';
import * as step4 from './fixtures/step4SharePayload.ts';
import { apisReplies, problemReply, versionFacts } from '../../test/contractBodies.ts';

const BASE = 'https://api.test';
const SPEC = 'spec_0123456789abcdef0123456789abcdef';
const CV = 'cv_0123456789abcdef0123456789abcdef';
const VERSION = `/v2/datasets/${SPEC}/versions/${CV}`;

const sha256 = (bytes: string): string => createHash('sha256').update(bytes).digest('hex');

// The version's stored files. The bundle is written after the capture.
const BYTES: Record<string, string> = {
    csv: 'country,year,value\nKEN,2024,1\n',
    parquet: 'PAR1 frame PAR1',
    xlsx: 'PK xlsx',
    bundle: 'PK zip of the csv and its descriptor',
};

const MEDIA: Record<string, string> = {
    csv: 'text/csv',
    parquet: 'application/vnd.apache.parquet',
    xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    bundle: 'application/zip',
};

const storage = (format: string): string => `https://storage.test/${format}`;

/** A dfo-apis double holding one version whose bundle is `bundle`. Every
 *  file link answers 302 to its storage URL, whose bytes `served` reads. */
const fakeApi = () => {
    let bundle: 'pending' | 'stored' = 'pending';
    const formats = (): string[] =>
        ['bundle', 'csv', 'parquet', 'xlsx'].filter(
            (format) => format !== 'bundle' || bundle === 'stored',
        );
    // Route 10's facts, the bundle first so a format preference would take it.
    const facts = () =>
        versionFacts({
            id: CV,
            dataset: SPEC,
            files: Object.fromEntries([
                ...(bundle === 'pending'
                    ? [['bundle', { href: `${VERSION}/data?format=bundle`, state: 'pending' }]]
                    : []),
                ...formats().map((format) => [
                    format,
                    // Route 10 states bytes and a digest for csv and parquet; xlsx
                    // and the bundle are links alone.
                    format === 'csv' || format === 'parquet'
                        ? {
                              href: `${VERSION}/data?format=${format}`,
                              bytes: BYTES[format]!.length,
                              sha256: sha256(BYTES[format]!),
                              state: 'stored',
                          }
                        : { href: `${VERSION}/data?format=${format}`, state: 'stored' },
                ]),
            ]),
        });
    // The v1 version door's answer for the same version.
    const manifest = () => ({
        content_version: CV,
        artifacts: formats().map((format) => ({
            artifact_digest: `sha256:${sha256(BYTES[format]!)}`,
            url: `/api/datasets/${SPEC}/${CV}/files/sha256:${sha256(BYTES[format]!)}`,
            bytes: BYTES[format]!.length,
            media_type: MEDIA[format]!,
            created_at: '2026-12-15T00:00:00Z',
            tier: 'pinned',
            rendering: {
                format: format === 'bundle' ? 'csv' : format,
                bundle: format === 'bundle',
                layout: 'frame',
            },
        })),
    });
    const json = (body: unknown, status = 200) =>
        new Response(JSON.stringify(body), {
            status,
            headers: { 'content-type': 'application/json' },
        });
    const fetchImpl = apisReplies((async (url: string, init: RequestInit = {}) => {
        const path = url.slice(BASE.length);

        if (init.method === 'POST' && path === `/v2/datasets/${SPEC}/versions`) {
            return json(facts());
        }

        if (init.method === 'POST' && path === `/api/datasets/${SPEC}/${CV}/pin`) {
            return json({});
        }

        if (path === VERSION) {
            return json(facts());
        }

        const format = new URL(url).searchParams.get('format');

        if (path.startsWith(`${VERSION}/data`) && format && formats().includes(format)) {
            return new Response(null, { status: 302, headers: { location: storage(format) } });
        }

        return problemReply(404, 'not_found');
    }) as typeof fetch);

    return {
        fetchImpl,
        manifest,
        setBundle: (state: typeof bundle) => {
            bundle = state;
        },
        // The bytes behind a storage URL (route 11's 302) or a v1 file link.
        served: (location: string): string => {
            const format =
                formats().find((name) => location === storage(name)) ??
                formats().find((name) =>
                    location.endsWith(`/files/sha256:${sha256(BYTES[name]!)}`),
                );

            assert.ok(format, `nothing stored at ${location}`);

            return BYTES[format]!;
        },
    };
};

const PART: SearchSharePart = {
    partIndex: 0,
    variableText: 'aid to Kenya',
    specId: SPEC,
    identity: {},
    operations: [],
    definition: {},
};

const record = (payload: unknown): ShareRecord => ({
    id: 'abc',
    kind: 'search',
    mode: 'snapshot',
    title: 'aid to Kenya',
    revision: null,
    slots: [],
    payload,
    createdAt: '2026-12-15T00:00:00Z',
});

/** Saves the share as POST /api/share does, returning its stored payload. */
const save = async (api: ReturnType<typeof fakeApi>) => {
    const captured = await captureShareSnapshot({
        versions: true,
        base: BASE,
        specId: SPEC,
        definition: {},
        principal: 'test-principal',
        pollDeadlineMs: 1000,
        fetchImpl: api.fetchImpl,
    });

    return JSON.parse(
        JSON.stringify(searchSharePayload('aid to Kenya', [{ part: PART, captured }])),
    );
};

/** Reopens the stored `payload` and downloads it as the download route
 *  does with the setting `versions`, returning the bytes served. */
const download = async (
    api: ReturnType<typeof fakeApi>,
    payload: unknown,
    versions: boolean,
    read = searchShareOf,
    query = new URLSearchParams(),
): Promise<{ bytes: string; digest: string | null }> => {
    const share = read(record(payload));

    assert.ok(share);

    const target = selectShareDownload({ share, query });

    assert.equal(target.kind, 'snapshot');

    const digest = target.kind === 'snapshot' ? target.artifactDigest : null;
    const onVersion = versionSnapshot(target, versions);

    if (onVersion) {
        const answer = await serveVersionDownload({
            base: BASE,
            ...onVersion,
            fetchImpl: api.fetchImpl,
        });

        assert.equal(answer.kind, 'redirect');

        return { bytes: api.served(answer.kind === 'redirect' ? answer.location : ''), digest };
    }

    const file = sharedSnapshotFile(api.manifest(), digest);

    assert.ok(file);

    return { bytes: api.served(file.url), digest };
};

// The previous website release reads a stored part without `version`.
const withoutVersion = (payload: { parts: Record<string, unknown>[] }) => ({
    ...payload,
    parts: payload.parts.map((part) => {
        const read = { ...part };

        delete read['version'];

        return read;
    }),
});

test('a /v2 snapshot share serves its stored CSV bytes on every path, before and after the bundle is ready', async () => {
    const api = fakeApi();
    const payload = await save(api);

    assert.equal(payload.parts[0].artifact_digest, `sha256:${sha256(BYTES.csv!)}`);
    assert.equal(payload.parts[0].version, CV);

    for (const bundle of ['pending', 'stored'] as const) {
        api.setBundle(bundle);

        for (const [path, opened] of [
            ['on', () => download(api, payload, true)],
            ['off', () => download(api, payload, false)],
            ['previous release', () => download(api, withoutVersion(payload), false)],
        ] as const) {
            const { bytes, digest } = await opened();

            assert.equal(`sha256:${sha256(bytes)}`, digest, `${path}, bundle ${bundle}`);
            assert.equal(bytes, BYTES.csv, `${path}, bundle ${bundle}`);
        }
    }
});

test('a row saved on the v1 path reads the v1 door by its digest with the setting on', async () => {
    const api = fakeApi();

    api.setBundle('stored');

    const bundleDigest = `sha256:${sha256(BYTES.bundle!)}`;
    const payload = searchSharePayload('aid to Kenya', [
        {
            part: PART,
            captured: { specId: SPEC, contentVersion: CV, artifactDigest: bundleDigest },
        },
    ]);
    const { bytes, digest } = await download(api, payload, true);

    assert.equal(digest, bundleDigest);
    assert.equal(`sha256:${sha256(bytes)}`, bundleDigest);
});

test('a sparse v2 snapshot serves the same edited part through either reader', async () => {
    const api = fakeApi();
    const captured = (await save(api)).parts[0];
    const edited = { ...captured, part_index: 7 };
    const other = { ...captured, part_index: 2, spec_id: 'spec_fedcba9876543210fedcba9876543210' };
    const stored = {
        identity_version: 2,
        query: 'aid to Kenya',
        parts: [other, edited],
        version_parts: [other, { ...edited, identity: { identity_version: 2 } }],
    };

    api.setBundle('stored');

    for (const read of [step4.searchShareOf, searchShareOf]) {
        const { bytes, digest } = await download(
            api,
            stored,
            true,
            read,
            new URLSearchParams('part=7'),
        );

        assert.equal(bytes, BYTES.csv);
        assert.equal(digest, `sha256:${sha256(bytes)}`);
    }
});

test('a derived snapshot downloads by its version when the v1 parts omit it', async () => {
    const api = fakeApi();
    const captured = (await save(api)).parts[0];
    const base = {
        ...captured,
        part_index: 2,
        spec_id: 'spec_fedcba9876543210fedcba9876543210',
        content_version: 'cv_fedcba9876543210fedcba9876543210',
        version: 'cv_fedcba9876543210fedcba9876543210',
        identity: { identity_version: 'spec1', shape: { kind: 'statvar_schema' } },
    };
    const derived = {
        ...captured,
        part_index: 7,
        identity: {
            identity_version: 2,
            inputs: { aid: base.spec_id },
            steps: [{ as: 'top', op: 'rank', input: 'aid', by: 'value' }],
        },
    };
    const query = new URLSearchParams('part=7');

    // A derived dataset has no legacy query, so the writer lists it only in version_parts.
    for (const parts of [[], [base]]) {
        const stored = record({
            identity_version: 2,
            query: 'aid to Kenya',
            parts,
            version_parts: [
                ...parts.map((part) => ({ ...part, identity: { identity_version: 2 } })),
                derived,
            ],
        });
        const previous = step4.searchShareOf(stored)!;
        const missing = selectShareDownload({ share: previous, query });

        assert.equal(missing.kind, 'refused');
        assert.equal(missing.status, 404);

        const share = searchShareOf(stored)!;
        const target = selectShareDownload({ share, query });

        assert.equal(target.kind, 'snapshot');
        for (const versions of [true, false]) {
            const reader = shareDownloadReader({ share, target, versions });

            assert.equal(reader.kind, 'version');
            assert.equal(reader.specId, SPEC);
            assert.equal(reader.version, CV);
            assert.equal(reader.artifactDigest, `sha256:${sha256(BYTES.csv!)}`);
            const answer = await serveVersionDownload({
                base: BASE,
                ...reader,
                fetchImpl: api.fetchImpl,
            });

            assert.equal(answer.kind, 'redirect');
            assert.equal(api.served(answer.location), BYTES.csv);
        }
    }
});
