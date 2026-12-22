import assert from 'node:assert/strict';
import test from 'node:test';

import { bindSnapshotParts, frozenRefSpecId, unreadableSpecIds } from '../frozenObservations.ts';
import {
    captureShareSnapshot,
    captureSnapshot,
    citeDownloadedVersion,
    keepDownloadedVersion,
    parseDownloadPin,
    PIN_REFUSED,
    PIN_UNAVAILABLE,
    pinVersionFrame,
    renderingArtifact,
    VERSION_NOT_KEPT,
} from '../snapshot.ts';
import { THIS_VERSION_WITHDRAWN, WITHDRAWN_TEXT } from '../withdrawn.ts';
import { shareFailure, shareRefused, SNAPSHOT_REFUSALS } from '../shareMessage.ts';
import { artifact } from './fixtures/dataset-documents.ts';
import {
    apisReplies,
    jobBody,
    problemBody,
    problemReply,
    versionFacts,
} from '../../test/contractBodies.ts';

// The manifest lists a statistics artifact, a Parquet frame, a
// column-enriched CSV bundle, then the plain CSV bundle a mint without
// options renders. A capture pins the plain CSV bundle; a version pin takes
// whichever the manifest lists first.
const artifacts: { artifact_digest: string; url: string; rendering: object }[] = [
    { artifact_digest: 'sha256:stats', url: 'u1', rendering: { statistics: 'series' } },
    { artifact_digest: 'sha256:frame', url: 'u2', rendering: { format: 'parquet', bundle: false } },
    {
        artifact_digest: 'sha256:cols',
        url: 'u3',
        rendering: { format: 'csv', bundle: true, columns: ['country_income'] },
    },
    { artifact_digest: 'sha256:csv', url: 'u4', rendering: { format: 'csv', bundle: true } },
];

type Call = { url: string; headers: Record<string, string>; body: unknown };

// A Datasets API double: the mint answers a manifest with `listed`, the
// pin answers `pinStatus`. Records every request.
const datasetsApi = (pinStatus: number, listed = artifacts) => {
    const calls: Call[] = [];
    const fetchImpl = (async (url: string, init: RequestInit) => {
        calls.push({
            url,
            headers: init.headers as Record<string, string>,
            body: JSON.parse(String(init.body)),
        });
        const isPin = url.endsWith('/pin');
        const status = isPin ? pinStatus : 200;
        const body = isPin
            ? status === 200
                ? {}
                : { code: 'refused', detail: `refused with ${status}` }
            : {
                  content_version: 'cv_abc',
                  definition: { spec_id: 'spec_crs' },
                  artifacts: listed,
              };

        return { ok: status < 300, status, json: async () => body } as Response;
    }) as typeof fetch;

    return { calls, fetchImpl };
};

const capture = (fetchImpl: typeof fetch, principal: string | undefined) =>
    captureSnapshot({
        base: 'https://api',
        specId: 'spec_crs',
        definition: { spec_id: 'spec_crs' },
        principal,
        pollDeadlineMs: 1_000,
        fetchImpl,
    });

test('captureSnapshot pins the plain CSV bundle, with the principal, and returns its digest', async () => {
    const { calls, fetchImpl } = datasetsApi(200);

    assert.deepEqual(await capture(fetchImpl, 'site'), {
        specId: 'spec_crs',
        contentVersion: 'cv_abc',
        artifactDigest: 'sha256:csv',
    });
    assert.deepEqual(
        calls.map((call) => call.url),
        ['https://api/api/datasets', 'https://api/api/datasets/spec_crs/cv_abc/pin'],
    );
    assert.equal(calls[0]!.headers['x-dfo-principal'], undefined);
    assert.equal(calls[1]!.headers['x-dfo-principal'], 'site');
    assert.deepEqual(calls[1]!.body, { schema_version: 1, artifact_digest: 'sha256:csv' });
});

test('captureSnapshot mints with the default options', async () => {
    const { calls, fetchImpl } = datasetsApi(200);

    await capture(fetchImpl, 'site');

    assert.equal('options' in (calls[0]!.body as object), false);
});

// Each listed rendering sets one MintOptions member beyond format and bundle, so it is a different
// file from the plain one listed after it. A false or null member sets nothing.
for (const [name, listed, asked, plain] of [
    ['columns', { columns: ['country_income'] }, { format: 'csv', bundle: true }, false],
    ['pivot', { pivot: { index: ['year'] } }, { format: 'csv', bundle: true }, false],
    ['groupby', { groupby: { by: ['stat_var'] } }, { format: 'csv', bundle: true }, false],
    ['layout', { layout: 'frame' }, { format: 'parquet', bundle: false }, false],
    [
        'without_party_totals',
        { without_party_totals: true },
        { format: 'csv', bundle: true },
        false,
    ],
    [
        'a false without_party_totals',
        { without_party_totals: false },
        { format: 'csv', bundle: true },
        true,
    ],
    ['a null layout', { layout: null }, { format: 'parquet', bundle: false }, true],
] as const) {
    test(`renderingArtifact ${plain ? 'takes' : 'skips'} a rendering with ${name}`, () => {
        const withMember = artifact({
            artifact_digest: 'sha256:member',
            rendering: { ...asked, ...listed },
        });
        const bare = artifact({ artifact_digest: 'sha256:plain', rendering: { ...asked } });

        assert.equal(
            renderingArtifact([withMember, bare], asked)?.artifact_digest,
            plain ? 'sha256:member' : 'sha256:plain',
        );
    });
}

test('captureSnapshot fails when the mint lists no plain CSV bundle', async () => {
    for (const listed of [[], artifacts.slice(0, 3)]) {
        const { calls, fetchImpl } = datasetsApi(200, listed);

        await assert.rejects(capture(fetchImpl, 'site'), { message: PIN_REFUSED });
        assert.equal(calls.length, 1);
    }
});

test('captureSnapshot fails when the pin is refused', async () => {
    const { fetchImpl } = datasetsApi(403);

    await assert.rejects(capture(fetchImpl, 'site'), { message: PIN_REFUSED, retryable: false });
});

test('captureSnapshot says whether a refused mint can be asked again', async () => {
    for (const [status, body, retryable] of [
        [429, { code: 'refused' }, true],
        [503, { code: 'refused' }, true],
        [422, { code: 'refused' }, false],
        [503, { code: 'refused', retryable: false }, false],
    ] as const) {
        const fetchImpl = (async () => Response.json(body, { status })) as typeof fetch;

        await assert.rejects(capture(fetchImpl, 'site'), { message: 'refused', retryable });
    }
});

// A pin that failed, from the door's answer to the share box's sentence.
const pinFailure = async (pin: () => Response) => {
    const { fetchImpl } = datasetsApi(200);
    const refused = await capture(
        (async (url: string, init: RequestInit) =>
            url.endsWith('/pin') ? pin() : fetchImpl(url, init)) as typeof fetch,
        'site',
    ).catch((error: unknown) => error as Error & { retryable: boolean });

    assert.ok(refused instanceof Error);

    return {
        code: refused.message,
        cause: (refused.cause as Error).message,
        shown: shareFailure(
            'snapshot',
            shareRefused({ retryable: refused.retryable }, refused.message),
        ),
    };
};

test('a pin a later try can outlive offers one, and a pin refused for good does not', async () => {
    const rows: [string, () => Response, boolean, string][] = [
        ...[408, 429, 500, 502, 503, 504].map(
            (status): [string, () => Response, boolean, string] => [
                String(status),
                () => new Response(null, { status }),
                true,
                `pin ${status}`,
            ],
        ),
        [
            'no answer',
            () => {
                throw new TypeError('fetch failed');
            },
            true,
            'pin 0',
        ],
        [
            'a 503 for good',
            () =>
                Response.json(
                    { code: 'refused', detail: 'Not here.', retryable: false },
                    { status: 503 },
                ),
            false,
            'Not here.',
        ],
    ];

    for (const [name, pin, passing, cause] of rows) {
        const failure = await pinFailure(pin);

        assert.equal(failure.code, passing ? PIN_UNAVAILABLE : PIN_REFUSED, name);
        assert.equal(failure.cause, cause, name);
        assert.deepEqual(
            failure.shown,
            passing
                ? {
                      text: SNAPSHOT_REFUSALS.pin_unavailable!.retry,
                      asksRetry: true,
                      offersLive: true,
                  }
                : {
                      text: SNAPSHOT_REFUSALS.pin_refused!.final,
                      asksRetry: false,
                      offersLive: true,
                  },
            name,
        );
    }
});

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

        await assert.rejects(
            citeDownloadedVersion({
                base: 'https://api',
                specId: V2_SPEC,
                contentVersion: V2_CV,
                artifactDigest: `sha256:${CSV_SHA}`,
                mintToken: () => 'token',
                fetchImpl: apisReplies((async (_url: URL, init: RequestInit) =>
                    init.method === 'POST'
                        ? problemReply(410, code)
                        : Response.json(
                              versionFacts({ id: V2_CV, dataset: V2_SPEC, files }),
                          )) as unknown as typeof fetch),
            }),
            { code: 'version_withdrawn', message },
        );
    });
}

test('captureSnapshot fails before minting when no principal is configured', async () => {
    const { calls, fetchImpl } = datasetsApi(200);

    await assert.rejects(capture(fetchImpl, undefined), { message: PIN_REFUSED });
    assert.equal(calls.length, 0);
});

// A Datasets API double whose mint answers 202 for `operationId` and whose
// every envelope names a hostile poll path: another surface, a `..`
// segment, then an absolute URL. The operation's own path answers pending
// twice, then done. Records every URL requested.
const asyncMint = (operationId: unknown) => {
    const hostile = [
        '/api/graph/x',
        '/api/datasets/operations/../../presentation/shares/x',
        'https://evil.example/api/datasets/operations/op_1f',
    ];
    const urls: string[] = [];
    let polls = 0;
    const fetchImpl = (async (url: string) => {
        urls.push(url);
        const answer = (status: number, body: unknown) =>
            ({ ok: status < 300, status, json: async () => body }) as Response;
        const envelope = (poll: string) => ({
            operation_id: operationId,
            status: 'pending',
            poll,
            retry_after_ms: 0,
        });

        if (url === 'https://api/api/datasets') {
            return answer(202, { operation: envelope(hostile[0]!) });
        }

        if (url === 'https://api/api/datasets/operations/op_1f') {
            polls += 1;

            return polls < hostile.length
                ? answer(200, { operation: envelope(hostile[polls]!) })
                : answer(200, {
                      operation: { operation_id: operationId, status: 'done' },
                      manifest: {
                          content_version: 'cv_abc',
                          definition: { spec_id: 'spec_crs' },
                          artifacts,
                      },
                  });
        }

        return url.endsWith('/pin') ? answer(200, {}) : answer(404, { code: 'not_found' });
    }) as typeof fetch;

    return { urls, fetchImpl };
};

// Slow (about 750 ms), because pollOperation floors each retry_after_ms at 250 ms.
test('captureSnapshot polls the operation by its id and never the poll path a response names', async () => {
    const { urls, fetchImpl } = asyncMint('op_1f');

    assert.equal(
        (
            await captureSnapshot({
                base: 'https://api',
                specId: 'spec_crs',
                definition: { spec_id: 'spec_crs' },
                principal: 'site',
                pollDeadlineMs: 5_000,
                fetchImpl,
            })
        ).artifactDigest,
        'sha256:csv',
    );
    assert.deepEqual(urls, [
        'https://api/api/datasets',
        ...Array(3).fill('https://api/api/datasets/operations/op_1f'),
        'https://api/api/datasets/spec_crs/cv_abc/pin',
    ]);
});

for (const [name, operationId] of [
    ['a path in the id', 'op_1f/../../graph'],
    ['upper-case hex', 'OP_1F'],
    ['a number', 42],
    ['no id', undefined],
] as const) {
    test(`captureSnapshot refuses an operation with ${name} before any poll`, async () => {
        const { urls, fetchImpl } = asyncMint(operationId);

        await assert.rejects(capture(fetchImpl, 'site'), { message: 'mint 202' });
        assert.deepEqual(urls, ['https://api/api/datasets']);
    });
}

const part = (specId: string, status = 'definite') => ({
    status,
    ...(status === 'definite' && { spec: { spec_id: specId } }),
});

test('a replay that returns another spec_id still binds the ref it answers', () => {
    const bindings = bindSnapshotParts(
        [{ specId: 'spec_stored_a' }, { specId: 'spec_stored_b' }, { specId: 'spec_stored_c' }],
        { parts: [part('spec_replayed_a'), part('spec_x', 'no_data'), part('spec_stored_c')] },
    );

    assert.equal(frozenRefSpecId(bindings, 0, 'spec_replayed_a'), 'spec_stored_a');
    assert.equal(frozenRefSpecId(bindings, 1, 'spec_x'), null);
    assert.equal(frozenRefSpecId(bindings, 2, 'spec_stored_c'), 'spec_stored_c');
    // An edit that moves the part to another spec_id drops the frozen rows.
    assert.equal(frozenRefSpecId(bindings, 0, 'spec_edited'), null);
    // The stored id alone does not reach the rows when the replay changed it.
    assert.equal(frozenRefSpecId(bindings, 0, 'spec_stored_a'), null);
});

test('a replay with a different part count leaves every part unreadable', () => {
    const bindings = bindSnapshotParts([{ specId: 'spec_a' }, { specId: 'spec_b' }], {
        parts: [part('spec_a'), part('spec_x', 'no_data'), part('spec_c')],
    });

    assert.equal(frozenRefSpecId(bindings, 0, 'spec_a'), null);
    assert.equal(frozenRefSpecId(bindings, 2, 'spec_c'), null);
    assert.deepEqual(
        [...unreadableSpecIds(bindings, new Map())],
        [
            ['spec_a', 'failed'],
            ['spec_c', 'failed'],
        ],
    );
});

test('an unreadable ref names the spec_id its part shows', () => {
    const bindings = bindSnapshotParts([{ specId: 'spec_a' }, { specId: 'spec_b' }], {
        parts: [part('spec_a2'), part('spec_b2')],
    });

    assert.deepEqual(
        [...unreadableSpecIds(bindings, new Map([['spec_b', 'withdrawn']]))],
        [['spec_b2', 'withdrawn']],
    );
    assert.deepEqual(
        [...unreadableSpecIds([], new Map([['spec_b', 'failed']]))],
        [['spec_b', 'failed']],
    );
});

const manifest = (listed: typeof artifacts) => ({
    content_version: 'cv_abc',
    definition: { spec_id: 'spec_crs' },
    artifacts: listed,
});

// A Datasets API double for the version pin: the version read answers
// `versionArtifacts` (or `versionStatus`), the mint answers `mintVersion`'s
// manifest, and every pin answers 200. Records every request.
const frameApi = ({
    versionArtifacts = [] as typeof artifacts,
    versionStatus = 200,
    mintVersion = 'cv_abc',
} = {}) => {
    const calls: { method: string; url: string; body: unknown }[] = [];
    const fetchImpl = (async (url: string, init: RequestInit) => {
        const method = init.method ?? 'GET';

        calls.push({ method, url, body: init.body ? JSON.parse(String(init.body)) : null });

        const [status, body] =
            method === 'GET'
                ? [versionStatus, manifest(versionArtifacts)]
                : url.endsWith('/pin')
                  ? [200, {}]
                  : [200, { ...manifest(artifacts), content_version: mintVersion }];

        return { ok: status < 300, status, json: async () => body } as Response;
    }) as typeof fetch;

    return { calls, fetchImpl };
};

const pinFrame = (fetchImpl: typeof fetch) =>
    pinVersionFrame({
        base: 'https://api',
        specId: 'spec_crs',
        contentVersion: 'cv_abc',
        definition: { spec_id: 'spec_crs' },
        principal: 'site',
        pollDeadlineMs: 1_000,
        fetchImpl,
    });

const pinnedDigests = (calls: { url: string; body: unknown }[]) =>
    calls
        .filter((call) => call.url.endsWith('/pin'))
        .map((call) => (call.body as { artifact_digest: string }).artifact_digest);

test('pinVersionFrame pins the first listed artifact and no other', async () => {
    const bundle = {
        artifact_digest: 'sha256:bundle',
        url: 'u4',
        rendering: { format: 'csv', bundle: true },
    };
    const { calls, fetchImpl } = frameApi({ versionArtifacts: [bundle, ...artifacts] });

    assert.equal(await pinFrame(fetchImpl), 'pinned');
    assert.deepEqual(pinnedDigests(calls), ['sha256:bundle']);
    assert.ok(calls.every((call) => call.url !== 'https://api/api/datasets'));
});

test('pinVersionFrame pins an already pinned artifact again, which repairs its reference', async () => {
    const pinned = artifacts.map((artifact) => ({ ...artifact, tier: 'pinned' }));
    const { calls, fetchImpl } = frameApi({ versionArtifacts: pinned });

    assert.equal(await pinFrame(fetchImpl), 'already_pinned');
    assert.deepEqual(pinnedDigests(calls), ['sha256:stats']);
});

test('pinVersionFrame mints a version that lists no artifact with the download inputs and pins it', async () => {
    const { calls, fetchImpl } = frameApi();

    assert.equal(await pinFrame(fetchImpl), 'minted');
    assert.deepEqual(pinnedDigests(calls), ['sha256:csv']);
    assert.deepEqual(calls.find((call) => call.url === 'https://api/api/datasets')?.body, {
        schema_version: 1,
        input: {
            kind: 'spec_id',
            spec_id: 'spec_crs',
            definition: { spec_id: 'spec_crs' },
        },
    });
});

test('pinVersionFrame pins nothing when the mint lands on a newer version', async () => {
    const { calls, fetchImpl } = frameApi({ mintVersion: 'cv_new' });

    await assert.rejects(pinFrame(fetchImpl), { message: 'snapshot_version_moved' });
    assert.deepEqual(pinnedDigests(calls), []);
});

test('pinVersionFrame refuses a version the API no longer serves', async () => {
    const { calls, fetchImpl } = frameApi({ versionStatus: 410 });

    await assert.rejects(pinFrame(fetchImpl), { message: 'version 410' });
    assert.equal(calls.length, 1);
});

test('pinVersionFrame sends the spec and version as one path segment each', async () => {
    const { calls, fetchImpl } = frameApi({ versionArtifacts: artifacts });

    await pinVersionFrame({
        base: 'https://api',
        specId: 'spec_a/../b?c#d',
        contentVersion: 'cv_%2e.',
        definition: {},
        principal: 'site',
        pollDeadlineMs: 1_000,
        fetchImpl,
    });
    assert.deepEqual(
        calls.map(({ method, url }) => `${method} ${url}`),
        [
            'GET https://api/api/datasets/spec_a%2F..%2Fb%3Fc%23d/cv_%252e.',
            'POST https://api/api/datasets/spec_a%2F..%2Fb%3Fc%23d/cv_%252e./pin',
        ],
    );
});

const pinBody = (fields: Record<string, unknown>) =>
    JSON.stringify({ specId: 'spec_crs', contentVersion: 'cv_abc', ...fields });

test('parseDownloadPin reads a download-pin body', () => {
    assert.deepEqual(parseDownloadPin(pinBody({ definition: { a: 1 } })), {
        specId: 'spec_crs',
        contentVersion: 'cv_abc',
        definition: { a: 1 },
        keep: null,
    });
    assert.deepEqual(parseDownloadPin(pinBody({ keep: `sha256:${'c5'.repeat(32)}` })), {
        specId: 'spec_crs',
        contentVersion: 'cv_abc',
        definition: null,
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
    ['a definition that is not an object', pinBody({ definition: 'x' })],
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
const V2_JOB = 'job_01J0000000000000000000000A';

// dfo-apis on the /v2 version path: route 8 answers 202 with a job (or
// `route8Status` with a problem), the job reads succeeded with the
// version's href, route 10 answers the facts, and the v1 pin route answers
// `pinStatus`. Records every request.
const versionsApi = ({ route8Status = 202, pinStatus = 200, pinCode = 'refused' } = {}) => {
    const calls: { method: string; url: string; headers: Record<string, string>; body: unknown }[] =
        [];
    const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
        new Response(JSON.stringify(body), {
            status,
            headers: {
                'content-type': status >= 400 ? 'application/problem+json' : 'application/json',
                ...headers,
            },
        });
    const fetchImpl = apisReplies((async (url: string, init: RequestInit = {}) => {
        const method = init.method ?? 'GET';

        calls.push({
            method,
            url,
            headers: (init.headers ?? {}) as Record<string, string>,
            body: init.body ? JSON.parse(String(init.body)) : null,
        });

        if (method === 'POST' && url === `https://api/v2/datasets/${V2_SPEC}/versions`) {
            return route8Status === 202
                ? json(202, jobBody({ id: V2_JOB, dataset: V2_SPEC, status: 'queued' }), {
                      location: `/v2/jobs/${V2_JOB}`,
                      'retry-after': '0',
                  })
                : json(
                      route8Status,
                      route8Status === 422
                          ? problemBody(422, 'too_many_rows', { detail: 'Too many rows.' })
                          : problemBody(route8Status, 'service_unavailable'),
                      route8Status === 503 ? { 'retry-after': '5' } : {},
                  );
        }

        if (url === `https://api/v2/jobs/${V2_JOB}`) {
            return json(
                200,
                jobBody({
                    id: V2_JOB,
                    dataset: V2_SPEC,
                    status: 'succeeded',
                    result: { kind: 'version', version: V2_CV, href: V2_VERSION, files: {} },
                }),
            );
        }

        if (url === `https://api${V2_VERSION}`) {
            return json(
                200,
                versionFacts({
                    id: V2_CV,
                    dataset: V2_SPEC,
                    files: {
                        csv: {
                            href: `${V2_VERSION}/data?format=csv`,
                            bytes: 42,
                            sha256: CSV_SHA,
                            state: 'stored',
                        },
                        parquet: {
                            href: `${V2_VERSION}/data?format=parquet`,
                            bytes: 21,
                            sha256: 'a1'.repeat(32),
                            state: 'stored',
                        },
                    },
                }),
            );
        }

        if (url.endsWith('/pin')) {
            return json(pinStatus, pinStatus === 200 ? {} : { code: pinCode });
        }

        return json(404, problemBody(404, 'not_found'));
    }) as typeof fetch);

    return { calls, fetchImpl };
};

const shareCapture = (fetchImpl: typeof fetch, versions: boolean, specId = V2_SPEC) =>
    captureShareSnapshot({
        versions,
        base: 'https://api',
        specId,
        definition: { spec_id: specId },
        principal: 'site',
        pollDeadlineMs: 1_000,
        fetchImpl,
    });

test('a share capture with V2_VERSIONS_ENABLED off mints and pins on the v1 path alone', async () => {
    const { calls, fetchImpl } = datasetsApi(200);

    assert.deepEqual(await shareCapture(fetchImpl, false, 'spec_crs'), {
        specId: 'spec_crs',
        contentVersion: 'cv_abc',
        artifactDigest: 'sha256:csv',
    });
    assert.deepEqual(
        calls.map((call) => call.url),
        ['https://api/api/datasets', 'https://api/api/datasets/spec_crs/cv_abc/pin'],
    );
});

test('a share capture with V2_VERSIONS_ENABLED on requests the version once and keeps its cv_ by the CSV digest', async () => {
    const { calls, fetchImpl } = versionsApi();

    assert.deepEqual(await shareCapture(fetchImpl, true), {
        specId: V2_SPEC,
        contentVersion: V2_CV,
        artifactDigest: `sha256:${CSV_SHA}`,
        version: V2_CV,
    });
    assert.deepEqual(
        calls.map((call) => `${call.method} ${call.url}`),
        [
            `POST https://api/v2/datasets/${V2_SPEC}/versions`,
            `GET https://api/v2/jobs/${V2_JOB}`,
            `GET https://api${V2_VERSION}`,
            `POST https://api/api/datasets/${V2_SPEC}/${V2_CV}/pin`,
        ],
    );
    assert.equal(calls[0]!.headers['Prefer'], 'wait=25');
    assert.equal(calls[3]!.headers['x-dfo-principal'], 'site');
    assert.deepEqual(calls[3]!.body, {
        schema_version: 1,
        artifact_digest: `sha256:${CSV_SHA}`,
    });
});

test('a refused version request fails the capture with its code and keeps nothing', async () => {
    const { calls, fetchImpl } = versionsApi({ route8Status: 422 });

    await assert.rejects(shareCapture(fetchImpl, true), {
        message: 'too_many_rows',
        retryable: false,
    });
    assert.equal(calls.length, 1);

    await assert.rejects(shareCapture(versionsApi({ route8Status: 503 }).fetchImpl, true), {
        message: 'service_unavailable',
        retryable: true,
    });
});

test('a refused keep fails the version capture', async () => {
    const { fetchImpl } = versionsApi({ pinStatus: 403 });

    await assert.rejects(shareCapture(fetchImpl, true), { message: PIN_REFUSED });
});

const keep = (fetchImpl: typeof fetch) =>
    keepDownloadedVersion({
        base: 'https://api',
        specId: V2_SPEC,
        contentVersion: V2_CV,
        artifactDigest: `sha256:${CSV_SHA}`,
        principal: 'site',
        nameCaller: (headers) => headers.set('x-dfo-caller', 'user:abc'),
        fetchImpl,
    });

test('a downloaded v2 version is kept by its CSV digest on the pin door, as the end caller', async () => {
    const { calls, fetchImpl } = versionsApi();

    await keep(fetchImpl);

    assert.deepEqual(
        calls.map((call) => `${call.method} ${call.url}`),
        [`POST https://api/api/datasets/${V2_SPEC}/${V2_CV}/pin`],
    );
    assert.equal(calls[0]!.headers['x-dfo-principal'], 'site');
    assert.equal(calls[0]!.headers['x-dfo-caller'], 'user:abc');
    assert.deepEqual(calls[0]!.body, { schema_version: 1, artifact_digest: `sha256:${CSV_SHA}` });
});

test("a pin door that keeps no v2 version refuses the download's keep as not kept", async () => {
    const { fetchImpl } = versionsApi({ pinStatus: 404, pinCode: 'snapshot_not_found' });

    await assert.rejects(keep(fetchImpl), { message: VERSION_NOT_KEPT });
    await assert.rejects(keep(versionsApi({ pinStatus: 403 }).fetchImpl), { message: PIN_REFUSED });
});
