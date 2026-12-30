import assert from 'node:assert/strict';
import test from 'node:test';

import type { SearchShareRef } from '../searchShare';
import { artifact } from './fixtures/dataset-documents.ts';
import {
    acceptsHtml,
    createWaitGate,
    MAX_UPSTREAM_WAITS,
    parsePreparingQuery,
    preparingDownloadPath,
    renderedFile,
    selectShareDownload,
    serveLatestVersionDownload,
    serveLiveDownload,
    serveVersionDownload,
    shareDownloadLinks,
    shareDownloadText,
    sharedSnapshotFile,
    type ShareDownload,
    shareDownloadReader,
} from '../shareDownload.ts';
import {
    apisReplies,
    problemReply,
    storedVersionReply,
    versionFacts,
} from '../../test/contractBodies.ts';
import { THIS_VERSION_WITHDRAWN, withdrawal } from '../withdrawn.ts';
import { contractExempt } from '../../test/contractReplies.ts';

const ref = (
    partIndex: number,
    specId: string,
    contentVersion: string | null = null,
    artifactDigest: string | null = null,
) =>
    ({
        partIndex,
        variableText: `variable ${partIndex}`,
        specId,
        identity: {},
        entityGroups: null,
        operations: [],
        assumptions: null,
        contentVersion,
        artifactDigest,
    }) satisfies SearchShareRef;

const CSV_BUNDLE = { format: 'csv', bundle: true };

const select = (mode: 'live' | 'snapshot', refs: SearchShareRef[], query = '') =>
    selectShareDownload({
        share: { id: 'abc', mode, refs },
        query: new URLSearchParams(query),
    });

const live = (refs: SearchShareRef[], query = '') => select('live', refs, query);

test('a single-dataset share needs no part, even when two parts fold onto it', () => {
    for (const refs of [[ref(0, 'spec_a1')], [ref(0, 'spec_a1'), ref(1, 'spec_a1')]]) {
        assert.deepEqual(live(refs), {
            kind: 'live',
            specId: 'spec_a1',
            rendering: CSV_BUNDLE,
            path: '/api/datasets/spec_a1?format=csv&bundle=true',
        });
    }
});

test('a share of several datasets refuses a missing part with the link to each', () => {
    const outcome = live([ref(0, 'spec_a1'), ref(1, 'spec_b2')]);

    assert.equal(outcome.kind, 'refused');
    assert.equal(outcome.kind === 'refused' && outcome.status, 400);
    assert.match(
        outcome.kind === 'refused' ? outcome.message : '',
        /\n\/s\/abc\/download\?part=0 .*variable 0\n\/s\/abc\/download\?part=1 .*variable 1$/,
    );
    assert.equal(live([ref(0, 'spec_a1'), ref(1, 'spec_b2')], 'part=1').kind, 'live');
});

test('a part the share does not hold is not found, and a malformed one is refused', () => {
    const refs = [ref(0, 'spec_a1'), ref(1, 'spec_b2')];

    assert.equal(statusOf(live(refs, 'part=2')), 404);
    assert.equal(statusOf(live(refs, 'part=one')), 400);
    assert.equal(statusOf(live([], '')), 404);
});

test('a snapshot link reads the stored version and refuses format or bundle', () => {
    const refs = [ref(0, 'spec_a1', 'cv_9f', 'sha256:kept')];

    assert.deepEqual(select('snapshot', refs), {
        kind: 'snapshot',
        specId: 'spec_a1',
        contentVersion: 'cv_9f',
        artifactDigest: 'sha256:kept',
        path: '/api/datasets/spec_a1/cv_9f',
    });

    for (const query of ['format=csv', 'bundle=true', 'bundle=false&format=xlsx']) {
        assert.equal(statusOf(select('snapshot', refs, query)), 400, query);
    }

    assert.equal(statusOf(select('snapshot', [ref(0, 'spec_a1')])), 404);
});

test('a live link passes the chosen format and bundle to the definition door', () => {
    assert.deepEqual(live([ref(0, 'spec_a1')], 'bundle=false&format=xlsx'), {
        kind: 'live',
        specId: 'spec_a1',
        rendering: { format: 'xlsx', bundle: false },
        path: '/api/datasets/spec_a1?format=xlsx&bundle=false',
    });
});

test('a live link refuses a format or bundle value the door does not take', () => {
    for (const query of ['format=json', 'format=', 'bundle=yes']) {
        assert.equal(statusOf(live([ref(0, 'spec_a1')], query)), 400, query);
    }
});

test('one dataset gets the bare download link, several get one link per part', () => {
    assert.deepEqual(shareDownloadLinks('abc', [ref(0, 'spec_a1'), ref(1, 'spec_a1')], 'live'), [
        { path: '/s/abc/download', ref: null },
    ]);
    assert.deepEqual(shareDownloadLinks('abc', [], 'live'), [
        { path: '/s/abc/download', ref: null },
    ]);

    const refs = [ref(0, 'spec_a1'), ref(2, 'spec_b2')];

    assert.deepEqual(shareDownloadLinks('abc', refs, 'live'), [
        { path: '/s/abc/download?part=0', ref: refs[0] },
        { path: '/s/abc/download?part=2', ref: refs[1] },
    ]);
});

test('distinct snapshots of one dataset have explicit links to each saved file', () => {
    const first = ref(2, 'spec_a1', 'cv_9f', 'sha256:first');
    const later = ref(7, 'spec_a1', 'cv_aa', 'sha256:later');
    const otherFile = ref(8, 'spec_a1', 'cv_9f', 'sha256:other');
    const refs = [first, later, otherFile];

    assert.deepEqual(
        shareDownloadLinks('abc', refs, 'snapshot').map(({ path }) => path),
        ['/s/abc/download?part=2', '/s/abc/download?part=7', '/s/abc/download?part=8'],
    );

    // A bare link names no part and serves the first.
    for (const [saved, query] of [
        [first, ''],
        ...refs.map((one) => [one, `part=${one.partIndex}`] as const),
    ] as const) {
        const selected = select('snapshot', refs, query);
        assert.equal(selected.kind, 'snapshot');
        assert.equal(selected.contentVersion, saved.contentVersion);
        assert.equal(selected.artifactDigest, saved.artifactDigest);
    }

    assert.equal(live(refs).kind, 'live');
    assert.equal(select('snapshot', [first, { ...first, partIndex: 5 }]).kind, 'snapshot');
});

// On Cloud Run the request's origin is the container's bind address, so a
// link built from it leads nowhere. Every link the route prints is a path.
test('the route links to the share, its parts and the preparing page by path alone', () => {
    const refusal = live([ref(0, 'spec_a1'), ref(1, 'spec_b2')]);
    const links = [
        ...(refusal.kind === 'refused' ? refusal.message : '').matchAll(/^\/\S*/gm),
        ...shareDownloadText('a/b', 'Gone.').matchAll(/\/\S*$/gm),
    ].map(([link]) => link);

    assert.deepEqual(links, ['/s/abc/download?part=0', '/s/abc/download?part=1', '/s/a%2Fb']);
    assert.equal(
        preparingDownloadPath('abc', 'op_1f', CSV_BUNDLE),
        '/s/abc/download/preparing?op=op_1f&format=csv&bundle=true',
    );

    for (const text of [
        refusal.kind === 'refused' ? refusal.message : '',
        shareDownloadText('abc', 'Gone.'),
    ]) {
        assert.doesNotMatch(text, /:\/\//);
    }
});

function statusOf(outcome: ReturnType<typeof selectShareDownload>): number | null {
    return outcome.kind === 'refused' ? outcome.status : null;
}

// A version manifest lists every rendering stored for the version: here an
// xlsx bundle and a column-enriched CSV bundle ahead of the plain CSV bundle.
const versionFiles = [
    artifact({
        artifact_digest: 'sha256:stats',
        url: 'u-stats',
        rendering: { statistics: 'series' },
    }),
    artifact({
        artifact_digest: 'sha256:xlsx',
        url: 'u-xlsx',
        rendering: { format: 'xlsx', bundle: true },
    }),
    artifact({
        artifact_digest: 'sha256:cols',
        url: 'u-cols',
        rendering: { format: 'csv', bundle: true, columns: ['country_income'] },
    }),
    artifact({ artifact_digest: 'sha256:csv', url: 'u-csv', rendering: CSV_BUNDLE }),
    artifact({
        artifact_digest: 'sha256:file',
        url: 'u-file',
        rendering: { format: 'csv', bundle: false },
    }),
];

const pinnedAs = (artifactDigest: string | null) => ({
    specId: 'spec_a',
    contentVersion: 'cv_1',
    artifactDigest,
});

test('a snapshot link serves the file its capture pinned, by digest', () => {
    const manifest = { artifacts: versionFiles };

    assert.deepEqual(sharedSnapshotFile(manifest, pinnedAs('sha256:cols')), {
        url: 'u-cols',
        digest: 'sha256:cols',
    });
    assert.deepEqual(sharedSnapshotFile(manifest, pinnedAs('sha256:xlsx'))?.url, 'u-xlsx');
});

test('a v1 link whose digest a /v2 version lists no more serves its plain CSV, and logs it once', (t) => {
    const warned = t.mock.method(console, 'warn', () => {});
    const gone = pinnedAs('sha256:gone');
    const file = { url: 'u-file', digest: 'sha256:file' };

    // The v1 door lists a `/v2` version's CSV in the frame layout.
    const frame = artifact({
        artifact_digest: 'sha256:file',
        url: 'u-file',
        rendering: { format: 'csv', bundle: false, layout: 'frame' },
    });

    assert.deepEqual(sharedSnapshotFile({ artifacts: [...versionFiles, frame] }, gone), file);
    assert.deepEqual(
        warned.mock.calls.map(({ arguments: [, fields] }) => fields),
        [{ spec: 'spec_a', cv: 'cv_1', digest: 'sha256:gone' }],
    );

    // A v1 version's bare CSV names its layout's number and can lack rows. It
    // serves nothing, and so does a file listed under the digest with no link.
    const v1 = { ...frame, rendering: { ...frame.rendering, layout: 5 } };

    warned.mock.resetCalls();
    assert.equal(sharedSnapshotFile({ artifacts: [...versionFiles, v1] }, gone), null);
    assert.equal(
        sharedSnapshotFile(
            {
                artifacts: [{ ...frame, artifact_digest: 'sha256:gone', url: '' }, frame],
            },
            gone,
        ),
        null,
    );
    assert.equal(warned.mock.callCount(), 0);
});

test('a snapshot stored without a digest serves the plain CSV bundle its capture minted', () => {
    assert.deepEqual(sharedSnapshotFile({ artifacts: versionFiles }, pinnedAs(null)), {
        url: 'u-csv',
        digest: 'sha256:csv',
    });
    assert.equal(sharedSnapshotFile({ artifacts: versionFiles.slice(0, 3) }, pinnedAs(null)), null);
});

test('a finished operation serves the rendering asked for, not the first bundle listed', () => {
    const manifest = { artifacts: versionFiles };

    assert.deepEqual(renderedFile(manifest, CSV_BUNDLE), { url: 'u-csv', digest: 'sha256:csv' });
    assert.deepEqual(renderedFile(manifest, { format: 'csv', bundle: false }), {
        url: 'u-file',
        digest: 'sha256:file',
    });
    assert.equal(renderedFile(manifest, { format: 'parquet', bundle: true }), null);
});

test('the preparing page reads its operation and rendering, and refuses a malformed one', () => {
    const parse = (query: string) => parsePreparingQuery(new URLSearchParams(query));

    assert.deepEqual(parse('op=op_1f&format=xlsx&bundle=false'), {
        operationId: 'op_1f',
        rendering: { format: 'xlsx', bundle: false },
    });
    assert.deepEqual(parse('op=op_1f')?.rendering, CSV_BUNDLE);

    for (const query of ['op=op_XY', 'format=csv', 'op=op_1f&format=json', 'op=op_1f&bundle=1']) {
        assert.equal(parse(query), null, query);
    }
});

test('a request is a browser when its Accept lists text/html', () => {
    assert.equal(acceptsHtml('text/html,application/xhtml+xml,*/*;q=0.8'), true);
    assert.equal(acceptsHtml('application/xhtml+xml, Text/HTML;q=0.9'), true);

    for (const accept of [null, '*/*', 'text/csv', 'text/html;q=0', 'application/json']) {
        assert.equal(acceptsHtml(accept), false, String(accept));
    }
});

test('the wait gate refuses past its cap and frees a slot once released', () => {
    const gate = createWaitGate(MAX_UPSTREAM_WAITS);
    const held = Array.from({ length: MAX_UPSTREAM_WAITS }, () => gate.tryEnter());

    assert.ok(held.every((release) => release !== null));
    assert.equal(gate.tryEnter(), null);

    held[0]!();
    held[0]!();

    assert.notEqual(gate.tryEnter(), null);
    assert.equal(gate.tryEnter(), null);
});

const liveTarget = (rendering = CSV_BUNDLE) =>
    live([ref(0, 'spec_a1')], `format=${rendering.format}&bundle=${rendering.bundle}`) as Extract<
        ShareDownload,
        { kind: 'live' }
    >;

const json = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
    });

const submitted = {
    operation: {
        operation_id: 'op_1f',
        status: 'pending',
        poll: '/api/datasets/operations/op_1f',
        retry_after_ms: 1000,
    },
};

// A Datasets API double: the definition door answers 202, and the
// operations door answers `pending` polls before the done manifest.
const asyncApi = ({ pending = 1 } = {}) => {
    const urls: string[] = [];
    let polls = 0;
    const fetchImpl = (async (url: string) => {
        urls.push(url);

        if (url.startsWith('https://api/api/datasets/operations/')) {
            polls += 1;

            return polls > pending
                ? json(200, {
                      operation: { operation_id: 'op_1f', status: 'done' },
                      manifest: {
                          content_version: 'cv_9f',
                          definition: { spec_id: 'spec_a1' },
                          artifacts: versionFiles,
                      },
                  })
                : json(200, {
                      operation: { operation_id: 'op_1f', status: 'running', poll: 'ignored' },
                  });
        }

        return json(202, submitted);
    }) as typeof fetch;

    return { urls, fetchImpl };
};

const serveLive = ({
    fetchImpl,
    html = false,
    gate = createWaitGate(MAX_UPSTREAM_WAITS),
    rendering = CSV_BUNDLE,
    waitMs,
    now,
}: {
    fetchImpl: typeof fetch;
    html?: boolean;
    gate?: ReturnType<typeof createWaitGate>;
    rendering?: { format: string; bundle: boolean };
    waitMs?: number;
    now?: () => number;
}) => {
    const pinned: string[] = [];
    const answer = serveLiveDownload({
        shareId: 'abc',
        target: liveTarget(rendering),
        html,
        base: 'https://api',
        gate,
        pin: async ({ digest }) => {
            pinned.push(digest);
        },
        fetchImpl,
        sleep: async () => {},
        ...(waitMs ? { waitMs } : {}),
        ...(now ? { now } : {}),
    });

    return { answer, pinned };
};

test('a code client waits on the operation, then gets the file asked for, pinned', async () => {
    const { urls, fetchImpl } = asyncApi({ pending: 2 });
    const { answer, pinned } = serveLive({
        fetchImpl,
        rendering: { format: 'csv', bundle: false },
    });

    assert.deepEqual(await answer, { kind: 'redirect', status: 302, location: 'u-file' });
    assert.deepEqual(pinned, ['sha256:file']);
    assert.deepEqual(urls, [
        'https://api/api/datasets/spec_a1?format=csv&bundle=false',
        ...Array(3).fill('https://api/api/datasets/operations/op_1f'),
    ]);
});

test('a browser is sent to the preparing page, which carries the rendering', async () => {
    const { urls, fetchImpl } = asyncApi();
    const { answer, pinned } = serveLive({ fetchImpl, html: true });

    assert.deepEqual(await answer, {
        kind: 'redirect',
        status: 303,
        location: '/s/abc/download/preparing?op=op_1f&format=csv&bundle=true',
    });
    assert.deepEqual(pinned, []);
    assert.equal(urls.length, 1);
});

test('a code client still waiting at the deadline gets 503 with Retry-After', async () => {
    const { fetchImpl } = asyncApi({ pending: Infinity });
    let clock = 0;
    const { answer, pinned } = serveLive({
        fetchImpl,
        waitMs: 5_000,
        now: () => (clock += 1_000),
    });
    const outcome = await answer;

    assert.equal(outcome.kind === 'reply' && outcome.status, 503);
    assert.equal(outcome.kind === 'reply' && outcome.retryAfter, '60');
    assert.deepEqual(pinned, []);
});

test('a full gate answers 503 at once, and a finished wait frees its slot', async () => {
    const gate = createWaitGate(1);
    let answerDoor!: () => void;
    const doorAnswered = new Promise<void>((resolve) => {
        answerDoor = resolve;
    });
    const urls: string[] = [];
    const fetchImpl = (async (url: string) => {
        urls.push(url);
        await doorAnswered;

        return json(200, { artifacts: [versionFiles[3]] });
    }) as typeof fetch;

    const first = serveLive({ fetchImpl, gate });
    const refused = await serveLive({ fetchImpl, gate }).answer;

    assert.equal(refused.kind === 'reply' && refused.status, 503);
    assert.equal(refused.kind === 'reply' && refused.retryAfter, '30');
    assert.equal(urls.length, 1);

    answerDoor();

    assert.deepEqual(await first.answer, { kind: 'redirect', status: 302, location: 'u-csv' });
    assert.equal((await serveLive({ fetchImpl, gate }).answer).kind, 'redirect');
});

test('a client that disconnects mid-poll ends its wait quietly and frees its slot', async (t) => {
    const errors = t.mock.method(console, 'error', () => {});
    const gate = createWaitGate(1);
    const client = new AbortController();
    const pinned: string[] = [];
    let polls = 0;
    const fetchImpl = (async (url: string) => {
        if (!url.includes('/operations/')) {
            return json(202, submitted);
        }

        polls += 1;
        client.abort();

        return json(200, { operation: { operation_id: 'op_1f', status: 'running' } });
    }) as typeof fetch;

    const answer = await serveLiveDownload({
        shareId: 'abc',
        target: liveTarget(),
        html: false,
        base: 'https://api',
        gate,
        pin: async ({ digest }) => {
            pinned.push(digest);
        },
        signal: client.signal,
        fetchImpl,
        sleep: async () => {},
    });

    assert.equal(answer.kind === 'reply' && answer.status, 499);
    assert.equal(polls, 1);
    assert.deepEqual(pinned, []);
    assert.equal(errors.mock.callCount(), 0);
    assert.notEqual(gate.tryEnter(), null);
});

const V2_SPEC = 'spec_0123456789abcdef0123456789abcdef';
const V2_CV = 'cv_0123456789abcdef0123456789abcdef';
const V2_VERSION = `/v2/datasets/${V2_SPEC}/versions/${V2_CV}`;
const CSV_DIGEST = `sha256:${'c5'.repeat(32)}`;
const STORAGE = 'https://storage.test/bucket/version.csv?sig=1';

// A share part captured with V2_VERSIONS_ENABLED on: its cv_ in `version`
// beside the content_version and CSV digest the v1 doors read.
const v2Ref = { ...ref(0, V2_SPEC, V2_CV, CSV_DIGEST), version: V2_CV };

test('a part captured on the /v2 path names its version beside the v1 version door', () => {
    assert.deepEqual(select('snapshot', [v2Ref]), {
        kind: 'snapshot',
        specId: V2_SPEC,
        contentVersion: V2_CV,
        artifactDigest: CSV_DIGEST,
        path: `/api/datasets/${V2_SPEC}/${V2_CV}`,
        version: V2_CV,
    });
});

test('a share written on the /v2 path reads with the setting off through the v1 door, by digest', () => {
    // The v1 version door's answer for a v2 version: its parquet and csv
    // files listed as artifacts under their sha256 digests.
    const manifest = {
        content_version: V2_CV,
        artifacts: [
            artifact({
                artifact_digest: `sha256:${'a1'.repeat(32)}`,
                url: 'u-parquet',
                rendering: { format: 'parquet', bundle: false, layout: 'frame' },
            }),
            artifact({
                artifact_digest: CSV_DIGEST,
                url: 'u-csv',
                rendering: { format: 'csv', bundle: false, layout: 'frame' },
            }),
        ],
    };

    assert.deepEqual(sharedSnapshotFile(manifest, pinnedAs(v2Ref.artifactDigest)), {
        url: 'u-csv',
        digest: CSV_DIGEST,
    });
});

const V2_CSV = {
    href: `${V2_VERSION}/data?format=csv`,
    bytes: 42,
    sha256: 'c5'.repeat(32),
    state: 'stored',
};
const V2_PARQUET = {
    href: `${V2_VERSION}/data?format=parquet`,
    bytes: 21,
    sha256: 'a1'.repeat(32),
    state: 'stored',
};

// dfo-apis on the /v2 path: route 10 answers `facts` (or `factsStatus`),
// and route 11 answers `data`. Records every request.
const versionPath = ({
    factsStatus = 200,
    factsVersion = V2_CV,
    factsUrl,
    files = {
        csv: V2_CSV,
        parquet: V2_PARQUET,
    } as Record<string, object>,
    data = () => new Response(null, { status: 302, headers: { location: STORAGE } }),
    exempt,
}: {
    factsStatus?: number;
    factsVersion?: string;
    factsUrl?: string;
    files?: Record<string, object>;
    data?: () => Response;
    exempt?: string;
} = {}) => {
    const calls: { url: string; redirect: RequestRedirect | undefined }[] = [];
    const fetchImpl = apisReplies((async (url: string, init: RequestInit = {}) => {
        calls.push({ url, redirect: init.redirect });

        if (url !== `https://api${V2_VERSION}`) {
            return data();
        }

        const reply =
            factsStatus === 200
                ? json(200, versionFacts({ id: factsVersion, dataset: V2_SPEC, files }))
                : problemReply(factsStatus, 'version_expired');

        if (factsUrl) Object.defineProperty(reply, 'url', { value: factsUrl });
        return exempt ? contractExempt(reply, exempt) : reply;
    }) as typeof fetch);

    return { calls, fetchImpl };
};

// The reader a download takes follows the format the share was stored in.
// A v1 share's snapshot reads `/v2` by its digest only when it was captured
// there and V2_VERSIONS_ENABLED is on; a v2 answer's share always reads `/v2`.
// No V2_SEARCH_ENABLED reading takes part, since a stored share outlives it.
const SNAPSHOT: ShareDownload = {
    kind: 'snapshot',
    specId: 'spec_a',
    contentVersion: 'cv_1',
    artifactDigest: 'sha256:aa',
    path: '/api/datasets/spec_a/cv_1',
};
const LIVE: ShareDownload = {
    kind: 'live',
    specId: 'spec_a',
    rendering: { format: 'csv', bundle: true },
    path: '/api/datasets/spec_a?format=csv&bundle=true',
};
const V2_READ = { kind: 'version', specId: 'spec_a', version: 'cv_1', artifactDigest: 'sha256:aa' };

for (const [name, identityVersion, target, versions, reader] of [
    ['a v1 live part', undefined, LIVE, true, { kind: 'live' }],
    ['a v1 capture, versions on', undefined, SNAPSHOT, true, { kind: 'snapshot' }],
    [
        'a /v2 capture of a v1 share, versions off',
        undefined,
        { ...SNAPSHOT, version: 'cv_1' },
        false,
        { kind: 'snapshot' },
    ],
    [
        'a /v2 capture of a v1 share, versions on',
        undefined,
        { ...SNAPSHOT, version: 'cv_1' },
        true,
        V2_READ,
    ],
    [
        'a v2 live part',
        2,
        LIVE,
        false,
        { kind: 'latest', specId: 'spec_a', rendering: LIVE.kind === 'live' && LIVE.rendering },
    ],
    ['a v2 snapshot, versions off', 2, { ...SNAPSHOT, version: 'cv_1' }, false, V2_READ],
    [
        'a v2 snapshot with no digest',
        2,
        { ...SNAPSHOT, version: 'cv_1', artifactDigest: null },
        true,
        { kind: 'refused', status: 404, message: 'This share stored no file of the dataset.' },
    ],
] as const) {
    test(`shareDownloadReader: ${name}`, () => {
        assert.deepEqual(
            shareDownloadReader({
                share: identityVersion ? { identityVersion } : {},
                target: target as Exclude<ShareDownload, { kind: 'refused' }>,
                versions,
            }),
            reader,
        );
    });
}

const serveVersion = (fetchImpl: typeof fetch) =>
    serveVersionDownload({
        base: 'https://api',
        specId: V2_SPEC,
        version: V2_CV,
        artifactDigest: CSV_DIGEST,
        fetchImpl,
    });

test('a /v2 part whose version has no zip answers the link of the CSV under its digest 302 to storage', async () => {
    const { calls, fetchImpl } = versionPath();

    assert.deepEqual(await serveVersion(fetchImpl), {
        kind: 'redirect',
        status: 302,
        location: STORAGE,
    });
    assert.deepEqual(calls, [
        { url: `https://api${V2_VERSION}`, redirect: undefined },
        { url: `https://api${V2_VERSION}/data?format=csv`, redirect: 'manual' },
    ]);
});

test('a download without a digest uses CSV from the verified fixed version when there is no bundle', async () => {
    const mappedVersion = `cv_${'ab'.repeat(16)}`;
    const mappedPath = `/v2/datasets/${V2_SPEC}/versions/${mappedVersion}`;
    const mappedCsv = { ...V2_CSV, href: `${mappedPath}/data?format=csv` };

    for (const [label, api, csv] of [
        ['exact', versionPath(), V2_CSV.href],
        [
            'mapped',
            versionPath({
                factsVersion: mappedVersion,
                factsUrl: `https://api${mappedPath}`,
                files: { csv: mappedCsv },
            }),
            mappedCsv.href,
        ],
        [
            'mismatched facts',
            versionPath({ factsVersion: mappedVersion, files: { csv: mappedCsv } }),
            null,
        ],
        ['mismatched file href', versionPath({ files: { csv: mappedCsv } }), null],
    ] as const) {
        const answer = await serveVersionDownload({
            base: 'https://api',
            specId: V2_SPEC,
            version: V2_CV,
            fetchImpl: api.fetchImpl,
        });

        assert.deepEqual(
            csv ? answer : [answer.kind, answer.kind === 'reply' && answer.status],
            csv ? { kind: 'redirect', status: 302, location: STORAGE } : ['reply', 502],
            label,
        );
        assert.deepEqual(
            api.calls.map(({ url }) => url),
            [`https://api${V2_VERSION}`, ...(csv ? [`https://api${csv}`] : [])],
            label,
        );
    }
});

test('only an old share with a fixed version takes the no-digest snapshot reader', () => {
    const target = { ...SNAPSHOT, artifactDigest: null };
    const versions = true;
    assert.deepEqual(shareDownloadReader({ share: {}, target, versions, nativeV2: true }), {
        kind: 'legacy-version',
        specId: target.specId,
        version: target.contentVersion,
    });
    assert.deepEqual(shareDownloadReader({ share: {}, target, versions: false }), {
        kind: 'snapshot',
    });
    assert.partialDeepStrictEqual(
        shareDownloadReader({ share: { identityVersion: 2 }, target, versions }),
        {
            kind: 'refused',
            status: 404,
        },
    );
});

test('a /v2 part serves its version as the zip, and waits for one being written', async () => {
    const bundle = { href: `${V2_VERSION}/data?format=bundle` };

    const stored = versionPath({
        files: { bundle: { ...bundle, state: 'stored' }, csv: V2_CSV },
    });

    assert.equal((await serveVersion(stored.fetchImpl)).kind, 'redirect');
    assert.equal(stored.calls[1]!.url, `https://api${bundle.href}`);

    const pending = await serveVersion(
        versionPath({
            files: { bundle: { ...bundle, state: 'pending', ready_in: 9 }, csv: V2_CSV },
        }).fetchImpl,
    );

    assert.ok(pending.kind === 'reply');
    assert.deepEqual([pending.status, pending.retryAfter], [503, '9']);
});

test('a bundle listed with no wait keeps the download’s success or refusal', async (t) => {
    t.mock.method(console, 'error', () => {});
    const bundle = { href: `${V2_VERSION}/data?format=bundle`, state: 'pending' };
    const stored = () => new Response(null, { status: 302, headers: { location: STORAGE } });
    const serve = async (...answers: (() => Response)[]) => {
        const { calls, fetchImpl } = versionPath({
            files: { bundle, csv: V2_CSV },
            data: () => answers.shift()!(),
        });
        const answer = await serveVersion(fetchImpl);

        return {
            answer: answer.kind === 'reply' ? [answer.status, answer.retryAfter] : answer.kind,
            read: calls.slice(1).map(({ url }) => url.split('format=')[1]),
        };
    };

    assert.deepEqual(await serve(stored), { answer: 'redirect', read: ['bundle'] });
    assert.deepEqual(
        await serve(() =>
            problemReply(
                503,
                'service_unavailable',
                { cause: 'file_pending' },
                { 'Retry-After': '61' },
            ),
        ),
        { answer: [503, '61'], read: ['bundle'] },
    );
    assert.deepEqual(await serve(() => problemReply(410, 'version_withdrawn')), {
        answer: [410, undefined],
        read: ['bundle'],
    });
    assert.deepEqual(
        await serve(() => problemReply(503, 'capacity_exhausted'), stored).then(({ read }) => read),
        ['bundle'],
    );
    assert.deepEqual(await serve(() => problemReply(500, 'internal_error', { action: 'stop' })), {
        answer: [502, undefined],
        read: ['bundle'],
    });
});

test('a /v2 file not written yet answers 503 with the Retry-After route 11 names', async () => {
    const { fetchImpl } = versionPath({
        data: () =>
            problemReply(
                503,
                'service_unavailable',
                { cause: 'file_pending' },
                { 'Retry-After': '7', 'Cache-Control': 'no-store' },
            ),
    });
    const answer = await serveVersion(fetchImpl);

    assert.equal(answer.kind, 'reply');
    assert.equal(answer.kind === 'reply' && answer.status, 503);
    assert.equal(answer.kind === 'reply' && answer.retryAfter, '7');
});

test('an absent captured file answers 404, and a pending captured file answers 503', async () => {
    const unlisted = await serveVersion(
        versionPath({
            files: { parquet: V2_PARQUET },
        }).fetchImpl,
    );

    assert.equal(unlisted.kind === 'reply' && unlisted.status, 404);

    const pending = await serveVersion(
        versionPath({
            files: {
                csv: {
                    href: `${V2_VERSION}/data?format=csv`,
                    sha256: 'c5'.repeat(32),
                    state: 'pending',
                },
            },
        }).fetchImpl,
    );

    assert.equal(pending.kind === 'reply' && pending.status, 503);
    assert.equal(pending.kind === 'reply' && pending.retryAfter, '30');

    const gone = await serveVersion(versionPath({ factsStatus: 410 }).fetchImpl);

    assert.equal(gone.kind === 'reply' && gone.status, 404);

    const withdrawn = await serveVersion(
        apisReplies((async () =>
            problemReply(410, 'version_withdrawn')) as unknown as typeof fetch),
    );
    assert.deepEqual(withdrawn, { kind: 'reply', status: 410, text: THIS_VERSION_WITHDRAWN });

    // Withdrawn between the facts and the file's own link.
    assert.deepEqual(
        await serveVersion(
            versionPath({ data: () => problemReply(410, 'version_withdrawn') }).fetchImpl,
        ),
        { kind: 'reply', status: 410, text: THIS_VERSION_WITHDRAWN },
    );

    // Withdrawn between the file's link and the bundle's citation.
    const bundle = { href: `${V2_VERSION}/data?format=bundle`, state: 'stored' };

    assert.deepEqual(
        await serveVersionDownload({
            base: 'https://api',
            specId: V2_SPEC,
            version: V2_CV,
            fetchImpl: versionPath({ files: { csv: V2_CSV, bundle } }).fetchImpl,
            cite: async () => {
                throw withdrawal();
            },
        }),
        { kind: 'reply', status: 410, text: THIS_VERSION_WITHDRAWN },
    );
});

test('a replaced version names its successor without downloading the replacement', async () => {
    const next = [{ method: 'GET', href: `/v2/datasets/${V2_SPEC}/versions/cv_${'e'.repeat(32)}` }];
    const calls: string[] = [];
    const fetchImpl = apisReplies(async (input: string | URL | Request) => {
        calls.push(input instanceof Request ? input.url : String(input));
        return problemReply(410, 'version_replaced', { next });
    });
    assert.partialDeepStrictEqual(await serveVersion(fetchImpl), {
        kind: 'reply',
        status: 410,
        code: 'version_replaced',
        next,
    });
    assert.deepEqual(calls, [`https://api${V2_VERSION}`]);
});

// dfo-apis's route 8 for a live link with the v2 search on: `spec_old`
// answers 308 to the identity version 2 dataset, whose version request
// answers its facts, and route 11 answers 302 to storage.
const latestPath = (files: Record<string, object>) => {
    const calls: { url: string; method: string; redirect: RequestRedirect | undefined }[] = [];
    const fetchImpl = apisReplies((async (url: string, init: RequestInit = {}) => {
        calls.push({ url, method: init.method ?? 'GET', redirect: init.redirect });

        if (url === 'https://api/v2/datasets/spec_old/versions') {
            // fetch follows a 308 and keeps the POST; the facts name the new dataset.
            return storedVersionReply({ id: V2_CV, dataset: V2_SPEC, files });
        }

        return new Response(null, { status: 302, headers: { location: STORAGE } });
    }) as typeof fetch);

    return { calls, fetchImpl };
};

test('with the v2 search on, a live link reads the latest version and answers its file 302 to storage', async () => {
    const { calls, fetchImpl } = latestPath({
        csv: V2_CSV,
        xlsx: { href: `${V2_VERSION}/data?format=xlsx`, state: 'stored' },
        bundle: { href: `${V2_VERSION}/data?format=bundle`, state: 'stored' },
    });

    const answer = await serveLatestVersionDownload({
        base: 'https://api',
        specId: 'spec_old',
        rendering: { format: 'xlsx', bundle: false },
        gate: createWaitGate(MAX_UPSTREAM_WAITS),
        fetchImpl,
    });

    assert.deepEqual(answer, { kind: 'redirect', status: 302, location: STORAGE });
    assert.deepEqual(calls, [
        { url: 'https://api/v2/datasets/spec_old/versions', method: 'POST', redirect: undefined },
        { url: `https://api${V2_VERSION}/data?format=xlsx`, method: 'GET', redirect: 'manual' },
    ]);
});

test('the version readers name the end caller on every read', async () => {
    const callers: (string | null)[] = [];
    const files = {
        csv: V2_CSV,
        bundle: { href: `${V2_VERSION}/data?format=bundle`, state: 'stored' },
    };
    const optionsOver = (fetchImpl: typeof fetch) => ({
        base: 'https://api',
        nameCaller: (headers: Headers) => headers.set('x-dfo-caller', 'ip:reader'),
        fetchImpl: ((url, init) => {
            callers.push(new Headers(init?.headers).get('x-dfo-caller'));

            return fetchImpl(url, init);
        }) as typeof fetch,
    });

    await serveLatestVersionDownload({
        ...optionsOver(latestPath(files).fetchImpl),
        specId: 'spec_old',
        rendering: { format: 'csv', bundle: true },
        gate: createWaitGate(MAX_UPSTREAM_WAITS),
    });
    assert.deepEqual(callers.splice(0), ['ip:reader', 'ip:reader']);

    await serveVersionDownload({
        ...optionsOver(versionPath({ files }).fetchImpl),
        specId: V2_SPEC,
        version: V2_CV,
    });
    assert.deepEqual(callers, ['ip:reader', 'ip:reader']);
});

test('a refusal of the visitor passes on from every version read, with its wait', async (t) => {
    const logged = t.mock.method(console, 'error', () => {});
    const files = { bundle: { href: `${V2_VERSION}/data?format=bundle`, state: 'stored' } };
    const latest = (fetchImpl: typeof fetch) =>
        serveLatestVersionDownload({
            base: 'https://api',
            specId: 'spec_old',
            rendering: { format: 'csv', bundle: true },
            gate: createWaitGate(MAX_UPSTREAM_WAITS),
            fetchImpl,
        });
    const version = (fetchImpl: typeof fetch) =>
        serveVersionDownload({ base: 'https://api', specId: V2_SPEC, version: V2_CV, fetchImpl });
    const refuseFirst = (reply: () => Response) =>
        (async () =>
            contractExempt(
                reply(),
                'every read is given every refusal, declared there or not',
            )) as typeof fetch;
    // The version read answers, and the file link refuses.
    const refuseFile =
        (stored: typeof fetch, reply: () => Response): typeof fetch =>
        async (input, init) =>
            String(input).includes('/data?')
                ? contractExempt(
                      reply(),
                      'every read is given every refusal, declared there or not',
                  )
                : stored(input, init);
    const reads: [string, (reply: () => Response) => ReturnType<typeof latest>][] = [
        ['latest version', (reply) => latest(refuseFirst(reply))],
        ['latest file', (reply) => latest(refuseFile(latestPath(files).fetchImpl, reply))],
        ['version facts', (reply) => version(refuseFirst(reply))],
        ['version file', (reply) => version(refuseFile(versionPath({ files }).fetchImpl, reply))],
    ];

    for (const [name, read] of reads) {
        for (const [reply, expected] of [
            [
                () => problemReply(429, 'rate_limited', {}, { 'Retry-After': '17' }),
                { status: 429, code: 'rate_limited', retryAfter: '17' },
            ],
            [
                () => problemReply(429, 'allowance_exhausted', {}, { 'Retry-After': '40000' }),
                { status: 429, code: 'allowance_exhausted', retryAfter: '40000' },
            ],
            // A limit in front of dfo-apis sends no problem document.
            [
                () => new Response('slow down', { status: 429, headers: { 'Retry-After': '10' } }),
                { status: 429, code: 'rate_limited', retryAfter: '10' },
            ],
            [
                () => problemReply(401, 'unauthenticated', { cause: 'build_over_anonymous_cap' }),
                { status: 401, code: 'unauthenticated', cause: 'build_over_anonymous_cap' },
            ],
        ] as const) {
            const answer = await read(reply);

            assert.ok(answer.kind === 'reply', name);
            assert.deepEqual(answer, { kind: 'reply', text: answer.text, ...expected }, name);
        }

        assert.equal(logged.mock.callCount(), 0, name);

        // A 401 of the site's own credentials is no refusal of the visitor.
        const own = await read(() => problemReply(401, 'unauthenticated'));
        assert.equal(own.kind === 'reply' && own.status, 502, name);
        logged.mock.resetCalls();
    }
});

test('a live link whose dataset route 8 does not know answers 404', async () => {
    const fetchImpl = apisReplies((async () =>
        problemReply(404, 'dataset_unknown')) as unknown as typeof fetch);
    const answer = await serveLatestVersionDownload({
        base: 'https://api',
        specId: 'spec_gone',
        rendering: { format: 'csv', bundle: true },
        gate: createWaitGate(MAX_UPSTREAM_WAITS),
        fetchImpl,
    });

    assert.equal(answer.kind === 'reply' && answer.status, 404);
});

// The page of a live share requests the same latest version, so it meets every
// refusal route 8 gives.
test('a live link sends the reader to the share only where its page can draw the data', async () => {
    const toShare = /Open the share/;
    const latest = (fetchImpl: typeof fetch) =>
        serveLatestVersionDownload({
            base: 'https://api',
            specId: 'spec_old',
            rendering: { format: 'xlsx', bundle: false },
            gate: createWaitGate(MAX_UPSTREAM_WAITS),
            fetchImpl,
        });
    const refused = (answer: Awaited<ReturnType<typeof serveLatestVersionDownload>>) => {
        assert.ok(answer.kind === 'reply');
        assert.equal(answer.status, 422);

        return toShare.test(answer.text);
    };

    for (const code of [
        'population_empty',
        'excluded_by_registry',
        'scope_too_broad',
        'too_many_rows',
    ]) {
        const route8 = apisReplies((async () =>
            problemReply(422, code)) as unknown as typeof fetch);

        assert.equal(refused(await latest(route8)), false, code);
    }

    assert.equal(refused(await latest(latestPath({ csv: V2_CSV }).fetchImpl)), true);

    for (const [code, sent] of [
        ['excel_limit', true],
        ['over_ceiling', true],
        ['excluded_by_registry', false],
        ['facet_not_available', false],
    ] as const) {
        const door = (async () => json(422, { code })) as unknown as typeof fetch;

        assert.equal(refused(await serveLive({ fetchImpl: door }).answer), sent, code);
    }
});

test('a live v2 link past the waits cap answers 503 at once, and frees nothing it did not take', async () => {
    const gate = createWaitGate(1);
    const held = gate.tryEnter();
    const { calls, fetchImpl } = latestPath({
        csv: V2_CSV,
    });

    const answer = await serveLatestVersionDownload({
        base: 'https://api',
        specId: 'spec_old',
        rendering: { format: 'csv', bundle: false },
        gate,
        fetchImpl,
    });

    assert.equal(answer.kind === 'reply' && answer.status, 503);
    assert.deepEqual(calls, []);
    assert.equal(gate.tryEnter(), null);

    held?.();
    const again = await serveLatestVersionDownload({
        base: 'https://api',
        specId: 'spec_old',
        rendering: { format: 'csv', bundle: false },
        gate,
        fetchImpl,
    });

    assert.equal(again.kind, 'redirect');
    assert.ok(gate.tryEnter(), 'the read released its slot');
});

test('a withdrawn share part cannot serve a surviving file in its place', () => {
    const partial = {
        id: 'abc',
        mode: 'live' as const,
        refs: [ref(1, 'spec_a1')],
        withdrawnParts: [0],
    };
    const download = (part: string) =>
        selectShareDownload({ share: partial, query: new URLSearchParams({ part }) });
    const gone = { kind: 'refused', status: 410, message: THIS_VERSION_WITHDRAWN };

    assert.deepEqual(download('0'), gone);
    assert.deepEqual(download('1'), live(partial.refs, 'part=1'));
    assert.deepEqual(
        selectShareDownload({ share: { ...partial, refs: [] }, query: new URLSearchParams() }),
        gone,
    );
});

test('native v2 reads legacy snapshots by their stored version and live shares as latest', () => {
    assert.deepEqual(
        shareDownloadReader({ share: {}, target: SNAPSHOT, versions: true, nativeV2: true }),
        V2_READ,
    );
    assert.deepEqual(
        shareDownloadReader({ share: {}, target: LIVE, versions: true, nativeV2: true }),
        { kind: 'latest', specId: LIVE.specId, rendering: LIVE.rendering },
    );
});

test('a snapshot without a recorded version never downloads current rows', () => {
    const share = { id: 'old', mode: 'snapshot' as const, refs: [ref(0, 'spec_a1')] };
    const target = selectShareDownload({ share, query: new URLSearchParams() });
    assert.equal(target.kind, 'refused');
    if (target.kind === 'refused') assert.equal(target.status, 404);
});

test('an explicitly requested captured digest never falls back to another file', async () => {
    const api = versionPath({
        files: {
            bundle: { href: `${V2_VERSION}/data?format=bundle`, state: 'stored' },
            csv: V2_CSV,
        },
    });
    const answer = await serveVersionDownload({
        base: 'https://api',
        specId: V2_SPEC,
        version: V2_CV,
        artifactDigest: `sha256:${'ff'.repeat(32)}`,
        fetchImpl: api.fetchImpl,
    });
    assert.equal(answer.kind, 'reply');
    if (answer.kind === 'reply') assert.equal(answer.status, 404);
    assert.deepEqual(
        api.calls.map(({ url }) => url),
        [`https://api${V2_VERSION}`],
    );
});

test('a snapshot receives the bundle when its CSV matches the captured digest', async () => {
    const api = versionPath({
        files: {
            bundle: { href: `${V2_VERSION}/data?format=bundle`, state: 'stored' },
            csv: V2_CSV,
        },
    });
    const cited: string[][] = [];
    const answer = await serveVersionDownload({
        base: 'https://api',
        specId: V2_SPEC,
        version: V2_CV,
        artifactDigest: CSV_DIGEST,
        fetchImpl: api.fetchImpl,
        cite: async (...args) => {
            cited.push(args);
        },
    });
    assert.deepEqual(answer, { kind: 'redirect', status: 302, location: STORAGE });
    assert.deepEqual(
        api.calls.map(({ url }) => url),
        [`https://api${V2_VERSION}`, `https://api${V2_VERSION}/data?format=bundle`],
    );
    assert.deepEqual(cited, [[V2_SPEC, V2_CV, CSV_DIGEST]]);
});

test('an older capture uses only its archive when the version lists a different CSV', async () => {
    const api = versionPath({
        files: {
            bundle: { href: `${V2_VERSION}/data?format=bundle`, state: 'stored' },
            csv: { ...V2_CSV, sha256: 'd6'.repeat(32) },
        },
    });
    const exact: unknown[] = [];
    const answer = await serveVersionDownload({
        base: 'https://api',
        specId: V2_SPEC,
        version: V2_CV,
        artifactDigest: CSV_DIGEST,
        fetchImpl: api.fetchImpl,
        exactFile: async (target) => {
            exact.push(target);
            return { url: 'https://storage.googleapis.com/bucket/captured' };
        },
    });
    assert.deepEqual(answer, {
        kind: 'redirect',
        status: 302,
        location: 'https://storage.googleapis.com/bucket/captured',
    });
    assert.deepEqual(exact, [{ specId: V2_SPEC, contentVersion: V2_CV, digest: CSV_DIGEST }]);
    assert.deepEqual(
        api.calls.map(({ url }) => url),
        [`https://api${V2_VERSION}`],
    );
});

for (const [status, code, archived] of [
    [404, 'version_unknown', true],
    [410, 'version_withdrawn', false],
    [410, 'version_expired', false],
] as const) {
    test(`a ${code} refusal ${archived ? 'checks the original digest' : 'stops before the archive'}`, async () => {
        let attempted = false;
        const fetchImpl = apisReplies(async () => problemReply(status, code));
        const answer = await serveVersionDownload({
            base: 'https://api',
            specId: V2_SPEC,
            version: V2_CV,
            artifactDigest: CSV_DIGEST,
            fetchImpl,
            exactFile: async () => {
                attempted = true;
                return { url: 'https://storage.googleapis.com/b/file' };
            },
        });
        assert.equal(attempted, archived);
        if (archived) {
            assert.deepEqual(answer, {
                kind: 'redirect',
                status: 302,
                location: 'https://storage.googleapis.com/b/file',
            });
        } else {
            assert.equal(answer.kind, 'reply');
        }
    });
}

test('only an exact standalone version_unknown checks the archive for a downloadable file', async () => {
    for (const [status, code, redirected, url, useArchive] of [
        [404, 'version_unknown', false, `https://api${V2_VERSION}`, true],
        [404, 'version_unknown', true, `https://api${V2_VERSION}`, false],
        [404, 'version_unknown', false, `https://api${V2_VERSION}0`, false],
        [404, 'not_found', false, `https://api${V2_VERSION}`, false],
        [410, 'version_withdrawn', false, `https://api${V2_VERSION}`, false],
        [410, 'version_expired', false, `https://api${V2_VERSION}`, false],
    ] as const) {
        const checks: unknown[] = [];
        const refusal = problemReply(status, code);
        Object.defineProperties(refusal, {
            redirected: { value: redirected },
            url: { value: url },
        });
        const answer = await serveVersionDownload({
            base: 'https://api',
            specId: V2_SPEC,
            version: V2_CV,
            fetchImpl: apisReplies(async (url) => {
                assert.equal(String(url), `https://api${V2_VERSION}`);
                return refusal;
            }),
            archivedVersionFile: async (target: unknown) => {
                checks.push(target);
                return { url: STORAGE };
            },
        });
        assert.deepEqual(
            checks,
            useArchive ? [{ specId: V2_SPEC, contentVersion: V2_CV }] : [],
            code,
        );
        if (useArchive) {
            assert.deepEqual(answer, { kind: 'redirect', status: 302, location: STORAGE });
        } else {
            assert.equal(answer.kind, 'reply');
            assert.equal(answer.status, code === 'version_withdrawn' ? 410 : 404);
        }
    }
});
