/**
 * The search page's links on the `/v2` version path (versionOpen.ts): which
 * link a URL names, the versions a share opens, the id map's answers to old
 * ids, the download links a version offers, and a v2 answer's share body.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { readVersionShareRequest } from '../../versionShare.ts';
import {
    csvColumnsHref,
    datasetLinkHref,
    latestFile,
    openLinkOf,
    openVersion,
    openVersions,
    openedShareOf,
    postVersionShare,
    seriesRows,
    shareTargets,
    sharedVersionParts,
    versionCautions,
    versionDownloads,
    versionFailureText,
    versionHeading,
    versionShareBody,
    type OpenedFacts,
    type OpenedShare,
} from '../versionOpen.ts';
import {
    apisReplies,
    datasetRef,
    problemBody,
    storedVersionReply,
    versionFacts,
} from '../../../test/contractBodies.ts';

const SPEC = 'spec_0123456789abcdef0123456789abcdef';
const NEW_SPEC = 'spec_fedcba9876543210fedcba9876543210';
const CV = 'cv_0123456789abcdef0123456789abcdef';
const NEW_CV = 'cv_fedcba9876543210fedcba9876543210';

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
    new Response(JSON.stringify(body), {
        status,
        headers: {
            'Content-Type': status >= 400 ? 'application/problem+json' : 'application/json',
            ...headers,
        },
    });

const files = (dataset: string, version: string) => ({
    csv: {
        href: `/v2/datasets/${dataset}/versions/${version}/data?format=csv`,
        bytes: 42,
        sha256: 'c5'.repeat(32),
        state: 'stored' as const,
    },
    xlsx: {
        href: `/v2/datasets/${dataset}/versions/${version}/data?format=xlsx`,
        state: 'stored' as const,
    },
    parquet: {
        href: `/v2/datasets/${dataset}/versions/${version}/data?format=parquet`,
        bytes: 42,
        sha256: 'a1'.repeat(32),
        state: 'stored' as const,
    },
    bundle: {
        href: `/v2/datasets/${dataset}/versions/${version}/data?format=bundle`,
        state: 'pending' as const,
    },
});

/** A scripted API: each request's method and URL, answered by `answer`. */
const api = (answer: (method: string, url: string) => Response) => {
    const calls: string[] = [];
    const fetchImpl = apisReplies(async (url: string, init: RequestInit = {}) => {
        const method = init.method ?? 'GET';

        calls.push(`${method} ${url}`);

        return answer(method, url);
    });

    return { calls, fetchImpl };
};

test('a URL names a share, one version, several datasets, a v1 permalink, or nothing', () => {
    const of = (query: string) => openLinkOf(new URLSearchParams(query));

    assert.deepEqual(of('share=abc'), { kind: 'share', id: 'abc' });
    assert.deepEqual(of(`spec=${SPEC}&v=${CV}`), {
        kind: 'datasets',
        targets: [{ partIndex: 0, dataset: SPEC, version: CV, question: null, standalone: true }],
    });
    assert.deepEqual(of(`spec=${SPEC}&spec=${NEW_SPEC}`), {
        kind: 'datasets',
        targets: [
            { partIndex: 0, dataset: SPEC, version: null, question: null },
            { partIndex: 1, dataset: NEW_SPEC, version: null, question: null },
        ],
    });
    assert.equal(of('q=aid&s=state'), null);
    assert.equal(of('q=aid'), null);
    assert.equal(of('spec=nope'), null);
    assert.equal(of(`spec=${SPEC}&spec=${NEW_SPEC}&v=${CV}`), null);
});

test('a dataset permalink round-trips through openLinkOf', () => {
    const href = datasetLinkHref([SPEC, NEW_SPEC]);
    const link = openLinkOf(new URL(href, 'https://site').searchParams);

    assert.deepEqual(link?.kind === 'datasets' && link.targets.map((target) => target.dataset), [
        SPEC,
        NEW_SPEC,
    ]);
    assert.equal(datasetLinkHref([SPEC], CV), `/data?spec=${SPEC}&v=${CV}&iv=2`);
});

test('a snapshot share opens the version each part stored, a live share the latest', () => {
    const share = (mode: OpenedShare['mode']): OpenedShare => ({
        id: 'abc',
        mode,
        query: 'aid to Chad',
        refs: [
            // A v2 capture names `version`; a v1 capture only `contentVersion`.
            { partIndex: 0, variableText: 'aid', specId: SPEC, contentVersion: CV, version: CV },
            { partIndex: 1, variableText: 'debt', specId: NEW_SPEC, contentVersion: NEW_CV },
        ],
    });

    assert.deepEqual(
        shareTargets(share('snapshot')).map(({ dataset, version }) => [dataset, version]),
        [
            [SPEC, CV],
            [NEW_SPEC, NEW_CV],
        ],
    );
    assert.deepEqual(
        shareTargets(share('live')).map(({ version }) => version),
        [null, null],
    );
});

test('a version opens on route 10, and the facts name its dataset after a 308', async () => {
    const { calls, fetchImpl } = api(() =>
        // fetch has followed the id map's 308 to the kept version.
        json(200, versionFacts({ id: NEW_CV, dataset: NEW_SPEC, sentence: 'Aid to Chad.' })),
    );
    const opened = await openVersion(
        { partIndex: 0, dataset: SPEC, version: CV, question: null },
        { base: '', fetchImpl },
    );

    assert.deepEqual(calls, [`GET /v2/datasets/${SPEC}/versions/${CV}`]);
    assert.equal(opened.dataset, NEW_SPEC);
    assert.equal(opened.facts.id, NEW_CV);
    assert.equal(opened.instead, null);
});

test('an old version the id map keeps no copy of opens the latest of the dataset its 404 names', async () => {
    const link = openLinkOf(new URLSearchParams({ spec: SPEC, v: CV }));
    assert.ok(link?.kind === 'datasets');
    const { calls, fetchImpl } = api((method) =>
        method === 'GET'
            ? json(
                  404,
                  problemBody(404, 'not_found', {
                      next: [{ method: 'GET', href: `/v2/datasets/${NEW_SPEC}` }],
                  }),
              )
            : storedVersionReply({
                  id: NEW_CV,
                  dataset: NEW_SPEC,
                  files: files(NEW_SPEC, NEW_CV),
              }),
    );
    const opened = await openVersion(link.targets[0]!, { base: '', fetchImpl });

    assert.deepEqual(calls, [
        `GET /v2/datasets/${SPEC}/versions/${CV}`,
        `POST /v2/datasets/${NEW_SPEC}/versions`,
    ]);
    assert.equal(opened.instead, 'latest');
    assert.equal(opened.facts.id, NEW_CV);
});

test('a dataset with no version opens its latest on route 8, and a refusal rejects', async () => {
    const latest = api(() => storedVersionReply({ id: CV, dataset: SPEC }));

    await openVersion(
        { partIndex: 0, dataset: SPEC, version: null, question: null },
        { base: '', fetchImpl: latest.fetchImpl },
    );
    assert.deepEqual(latest.calls, [`POST /v2/datasets/${SPEC}/versions`]);

    const refused = problemBody(422, 'too_many_rows');
    const gone = problemBody(410, 'version_expired');

    for (const [version, status, problem] of [
        [CV, 410, gone],
        [null, 422, refused],
    ] as const) {
        const { fetchImpl } = api(() => json(status, problem));

        await assert.rejects(
            openVersion(
                { partIndex: 0, dataset: SPEC, version, question: null },
                { base: '', fetchImpl },
            ),
            { status, problem },
        );
    }
});

test('a link opens its other parts beside one that does not open', async () => {
    const targets = [
        { partIndex: 0, dataset: SPEC, version: CV, question: 'aid' },
        { partIndex: 1, dataset: NEW_SPEC, version: NEW_CV, question: 'debt' },
    ];
    const opening = (code: string) =>
        openVersions(targets, {
            base: '',
            fetchImpl: api((_, url) =>
                url.includes(NEW_SPEC)
                    ? json(200, versionFacts({ id: NEW_CV, dataset: NEW_SPEC }))
                    : json(410, problemBody(410, code)),
            ).fetchImpl,
        });
    const [gone, kept] = await opening('version_withdrawn');

    assert.deepEqual(gone, { target: targets[0], facts: null, failure: null });
    assert.equal(kept?.facts?.id, NEW_CV);

    const [expired, beside] = await opening('version_expired');

    assert.equal(expired?.facts, null);
    assert.ok(expired && 'failure' in expired && expired.failure);
    assert.equal(beside?.facts?.id, NEW_CV);
});

for (const [name, successor, code, failure] of [
    ['opens at its successor', 200, null, undefined],
    ['reads as withdrawn when its successor was', 410, 'version_withdrawn', null],
    ['reads as withdrawn when its successor was replaced since', 410, 'version_replaced', null],
    [
        'says its data could not be read when its successor could not for now',
        503,
        'service_unavailable',
        'The data could not be read.',
    ],
] as const) {
    test(`a replaced version of a link ${name}`, async () => {
        const target = { partIndex: 0, dataset: SPEC, version: CV, question: 'aid' };
        const href = `/v2/datasets/${NEW_SPEC}/versions/${NEW_CV}`;
        const { calls, fetchImpl } = api((_, url) =>
            url.includes(NEW_CV)
                ? json(
                      successor,
                      code
                          ? problemBody(successor, code)
                          : versionFacts({ id: NEW_CV, dataset: NEW_SPEC }),
                      successor === 503 ? { 'Retry-After': '1', 'Cache-Control': 'no-store' } : {},
                  )
                : json(
                      410,
                      problemBody(410, 'version_replaced', { next: [{ method: 'GET', href }] }),
                  ),
        );
        const [opened] = await openVersions([target], { base: '', fetchImpl });

        assert.deepEqual(calls, [`GET /v2/datasets/${SPEC}/versions/${CV}`, `GET ${href}`]);
        assert.deepEqual(opened?.target, target);
        assert.equal(opened?.facts?.id, code ? undefined : NEW_CV);
        assert.ok(opened);
        assert.equal('instead' in opened ? opened.instead : null, code ? null : 'successor');
        assert.equal('failure' in opened ? opened.failure : undefined, failure);
    });
}

test('a replaced version of a link that names no successor reads as withdrawn', async () => {
    const target = { partIndex: 0, dataset: SPEC, version: CV, question: 'aid' };
    const { fetchImpl } = api(() => json(410, problemBody(410, 'version_replaced')));

    assert.deepEqual(await openVersions([target], { base: '', fetchImpl }), [
        { target, facts: null, failure: null },
    ]);

    // Nothing was withdrawn when the link names no version.
    const latest = { ...target, version: null };

    assert.deepEqual(await openVersions([latest], { base: '', fetchImpl }), [
        { target: latest, facts: null, failure: 'The data could not be read.' },
    ]);
});

test('a replaced version opens only a validated GET of an exact successor', async () => {
    const url = `/v2/datasets/${NEW_SPEC}/versions/${NEW_CV}`;
    const link = openLinkOf(new URLSearchParams({ spec: SPEC, v: CV }));
    assert.ok(link?.kind === 'datasets');
    const { calls, fetchImpl } = api((_method, path) =>
        path === url
            ? json(200, versionFacts({ id: NEW_CV, dataset: NEW_SPEC }))
            : json(
                  410,
                  problemBody(410, 'version_replaced', {
                      next: [
                          {
                              method: 'POST',
                              href: `/v2/datasets/${NEW_SPEC}/versions/${CV}`,
                              body: {},
                          },
                          { method: 'GET', href: `/v2/datasets/%2e%2e/versions/${NEW_CV}` },
                          { method: 'GET', href: url },
                      ],
                  }),
              ),
    );
    const [opened] = await openVersions(link.targets, { base: '', fetchImpl });

    assert.ok(opened?.facts);
    assert.equal(opened.instead, 'successor');
    assert.deepEqual(calls, [`GET /v2/datasets/${SPEC}/versions/${CV}`, `GET ${url}`]);
});

test('a replaced standalone link keeps the successor’s latest-data fallback', async () => {
    const link = openLinkOf(new URLSearchParams({ spec: SPEC, v: CV }));
    assert.ok(link?.kind === 'datasets');
    const successor = `/v2/datasets/${NEW_SPEC}/versions/${NEW_CV}`;
    const { calls, fetchImpl } = api((method, url) => {
        if (method === 'POST') return storedVersionReply({ id: NEW_CV, dataset: NEW_SPEC });
        return url === successor
            ? json(
                  404,
                  problemBody(404, 'version_unknown', {
                      next: [{ method: 'GET', href: `/v2/datasets/${NEW_SPEC}` }],
                  }),
              )
            : json(
                  410,
                  problemBody(410, 'version_replaced', {
                      next: [{ method: 'GET', href: successor }],
                  }),
              );
    });
    const [opened] = await openVersions(link.targets, { base: '', fetchImpl });

    assert.ok(opened?.facts);
    assert.equal(opened.instead, 'successor');
    assert.deepEqual(calls, [
        `GET /v2/datasets/${SPEC}/versions/${CV}`,
        `GET ${successor}`,
        `POST /v2/datasets/${NEW_SPEC}/versions`,
    ]);
});

test('a version offers each stored file at its route 11 link, with no column choice', () => {
    assert.deepEqual(versionDownloads({ files: files(SPEC, CV) }), [
        {
            format: 'csv',
            label: 'CSV',
            href: `/v2/datasets/${SPEC}/versions/${CV}/data?format=csv`,
            pending: false,
        },
        {
            format: 'xlsx',
            label: 'Excel',
            href: `/v2/datasets/${SPEC}/versions/${CV}/data?format=xlsx`,
            pending: false,
        },
        {
            format: 'parquet',
            label: 'Parquet',
            href: `/v2/datasets/${SPEC}/versions/${CV}/data?format=parquet`,
            pending: false,
        },
        {
            format: 'bundle',
            label: 'Bundle (CSV with citation and sources)',
            href: `/v2/datasets/${SPEC}/versions/${CV}/data?format=bundle`,
            pending: true,
        },
    ]);
});

test('a version offers no file whose link is no path or http address', () => {
    const { csv, xlsx } = files(SPEC, CV);

    assert.deepEqual(
        versionDownloads({
            files: { csv, xlsx: { ...xlsx, href: '//host.test/x' } },
        }).map(({ format }) => format),
        ['csv'],
    );
});

test('a CSV link names the optional columns kept, and the whole file where all are', () => {
    const csv = files(SPEC, CV).csv.href;
    const optional = ['unit_label', 'financingRecipient_code'];
    const columns = (...kept: string[]) =>
        new URL(csvColumnsHref(csv, optional, kept), 'https://x').searchParams;

    assert.equal(csvColumnsHref(csv, optional, optional), csv);
    assert.deepEqual(Object.fromEntries(columns('unit_label')), {
        format: 'csv',
        columns: 'unit_label',
    });
    assert.equal(columns().get('columns'), 'value');
});

test("a part's download requests the latest version and opens the file the facts list", async () => {
    const { calls, fetchImpl } = api(() =>
        storedVersionReply({ id: CV, dataset: SPEC, files: files(SPEC, CV) }),
    );

    assert.equal(
        (await latestFile(SPEC, 'xlsx', { base: '', fetchImpl })).open,
        `/v2/datasets/${SPEC}/versions/${CV}/data?format=xlsx`,
    );
    assert.deepEqual(calls, [`POST /v2/datasets/${SPEC}/versions`]);
    await assert.rejects(latestFile(SPEC, 'bundle', { base: '', fetchImpl }), {
        code: 'file_pending',
    });
});

test('a spent allowance is said in the words of the site, with what an account changes', () => {
    const said = (guest: boolean, allowance?: string, retry_after?: number) =>
        versionFailureText(
            Object.assign(new Error('the API says'), {
                code: 'allowance_exhausted',
                retryable: true,
                problem: { retry_after, params: { allowance } },
            }),
            guest,
        );
    const build = said(false, 'build', 40_000);

    assert.match(build, /datasets.*00:00 UTC/);
    assert.match(said(false, 'model_spend', 90), /searches.*2 minutes/);
    assert.match(said(false), /00:00 UTC/);
    assert.equal(said(true, 'build', 40_000).startsWith(`${build} Sign in`), true);
    // An account has the same limit on charts.
    assert.equal(said(true, 'component_writes'), said(false, 'component_writes'));
});

test('a failed download says when to try again, once, and only where that can help', () => {
    const retry = { retryable: true };
    const after = (retry_after: number, code = 'service_unavailable') => ({
        ...retry,
        code,
        problem: { retry_after },
    });

    for (const [message, fields, said] of [
        ['The store failed.', retry, 'The store failed. Try again in a minute.'],
        ['the limit is used', after(60), 'the limit is used. Try again in a minute.'],
        ['the limit is used', after(61), 'the limit is used.'],
        ['The store failed.', { retryable: false }, 'The store failed.'],
        ['writing failed; retry', retry, 'writing failed; retry.'],
        ['Not ready. Try again in 30 seconds.', retry, 'Not ready. Try again in 30 seconds.'],
        ['Ask again once one has started.', retry, 'Ask again once one has started.'],
    ] as const) {
        const error = Object.assign(new Error(message), fields);

        assert.equal(versionFailureText(error, false), said);
    }
});

test('the facts give the series rows, each latest value in its unit', () => {
    assert.deepEqual(
        seriesRows({
            series: [
                {
                    label: 'Chad',
                    unit: 'Year',
                    first: { period: '1990', value: 214.8 },
                    latest: { period: '2023', value: 103.3 },
                },
                {
                    label: 'Growth',
                    unit: 'RelativeChange',
                    first: { period: '1990', value: 0.1 },
                    latest: { period: '2023', value: 11.84 },
                },
            ],
        }),
        [
            { label: 'Chad', unit: 'Years', points: '1990–2023', latest: '103.3 (2023)' },
            {
                label: 'Growth',
                unit: 'Relative change',
                points: '1990–2023',
                latest: '1,184% (2023)',
            },
        ],
    );
});

test("an opened version's warnings read once each, amounts counted twice first", () => {
    const left = { code: 'members_left_out', severity: 'info', detail: 'Chad is left out.' };
    const twice = {
        code: 'amounts_overlap',
        severity: 'degraded',
        detail: 'Some amounts count twice.',
    };

    assert.deepEqual(versionCautions({ warnings: [left, twice, left] } as OpenedFacts), [
        'Some amounts count twice.',
        'Chad is left out.',
    ]);
    assert.deepEqual(versionCautions({}), []);
});

test('an opened version is headed by its title, with the sentence under it where that says more', () => {
    const title = 'Gross ODA per person to Kenya';
    const sentence = `${title}, 2015 to 2023. Current US dollars per person.`;

    assert.deepEqual(versionHeading({ title, sentence }), { title, description: sentence });
    assert.deepEqual(versionHeading({ title, sentence: `${title}.` }), { title });
    assert.deepEqual(versionHeading({ sentence }), { title: sentence });
    assert.deepEqual(versionHeading({}), { title: undefined });
});

test("a v2 answer's share body names each part's drawn version under the dataset that version belongs to, and is the request the share route reads", () => {
    const OTHER = 'spec_00000000000000000000000000000001';
    // Route 8 mapped SPEC: the drawn version's facts name this dataset.
    const MAPPED = 'spec_00000000000000000000000000000002';
    const parts = sharedVersionParts(
        [
            {
                index: 0,
                part: {
                    index: 0,
                    status: 'definite',
                    dataset: datasetRef(SPEC),
                    sentence: 's',
                    question: 'aid',
                },
            },
            // A chart that never loaded: no version drawn.
            {
                index: 1,
                part: { index: 1, status: 'definite', dataset: datasetRef(OTHER), sentence: 's' },
            },
            {
                index: 2,
                part: {
                    index: 2,
                    status: 'candidates',
                    candidates: [],
                    candidates_total: 0,
                    question: 'debt',
                },
            },
        ],
        {
            [SPEC]: {
                phase: 'ready',
                version: CV,
                dataset: MAPPED,
                rows: { items: [] },
                summary: {},
            },
            [OTHER]: { phase: 'loading' },
        },
    );
    const body = versionShareBody('snapshot', 'aid to Chad', parts);

    assert.deepEqual(readVersionShareRequest(body), {
        mode: 'snapshot',
        query: 'aid to Chad',
        parts: [
            { partIndex: 0, dataset: MAPPED, question: 'aid', version: CV },
            { partIndex: 1, dataset: OTHER, question: null, version: null },
        ],
    });
});

test("postVersionShare names dfo-apis' refusal code and cause from every share refusal", async () => {
    const answering = (status: number, body: unknown) => async () =>
        new Response(JSON.stringify(body), { status });
    const body = versionShareBody('snapshot', 'aid', []);

    assert.deepEqual(
        await postVersionShare(
            body,
            answering(422, {
                code: 'share_refused',
                retryable: false,
                detail: 'No share.',
                upstream_code: 'frame_unavailable',
                cause: 'expired',
            }),
        ),
        { refused: 'frame_unavailable:expired', retryable: false, detail: 'No share.' },
    );
    assert.deepEqual(
        await postVersionShare(
            body,
            answering(502, { code: 'transient_unavailable', upstream_code: 'service_unavailable' }),
        ),
        { refused: 'service_unavailable', retryable: true, detail: null },
    );
    assert.deepEqual(
        await postVersionShare(
            body,
            answering(502, {
                code: 'platform_refused',
                platform_code: 'too_many_rows',
                upstream_code: 'too_many_rows',
            }),
        ),
        { refused: 'too_many_rows', retryable: true, detail: null },
    );
    assert.deepEqual(await postVersionShare(body, answering(200, { id: 'abc' })), { id: 'abc' });
});

test('an unversioned old snapshot is visibly identified as live', () => {
    const [target] = shareTargets({
        id: 'old',
        mode: 'snapshot',
        query: 'aid',
        refs: [{ partIndex: 0, variableText: 'aid', specId: SPEC, contentVersion: null }],
    });
    assert.equal(target?.version, null);
    assert.equal(target?.liveFallback, true);
});

test('a malformed stored snapshot version is not treated as an unversioned live snapshot', async () => {
    const [target] = shareTargets({
        id: 'old',
        mode: 'snapshot',
        query: 'aid',
        refs: [{ partIndex: 0, variableText: 'aid', specId: SPEC, contentVersion: 'invalid' }],
    });
    assert.ok(target);
    assert.equal(target.version, 'invalid');
    assert.equal(target.liveFallback, undefined);
    const { calls, fetchImpl } = api(() => json(404, problemBody(404, 'not_found')));
    const [result] = await openVersions([target], { base: '', fetchImpl });
    assert.equal(result?.facts, null);
    assert.deepEqual(calls, [`GET /v2/datasets/${SPEC}/versions/invalid`]);
});

const capturedShare: OpenedShare = {
    id: 'OldS1234',
    mode: 'snapshot',
    query: 'Saved aid',
    refs: [
        {
            partIndex: 2,
            variableText: 'aid',
            specId: SPEC,
            contentVersion: CV,
            artifactDigest: `sha256:${'c5'.repeat(32)}`,
        },
    ],
};

test('an exact historical capture names its share download with an explicit part index', () => {
    const [target] = shareTargets(capturedShare);
    assert.equal(target?.savedFileHref, '/s/OldS1234/download?part=2');
});

test('captured-file metadata must bind the share and part to an exact version and digest', () => {
    const ref = capturedShare.refs[0]!;
    assert.deepEqual(openedShareOf(capturedShare, capturedShare.id), capturedShare);
    assert.equal(openedShareOf(capturedShare, 'Other123'), null);
    assert.equal(openedShareOf({ ...capturedShare, refs: [{}] }, capturedShare.id), null);
    assert.equal(
        openedShareOf({ ...capturedShare, withdrawnParts: ['2'] }, capturedShare.id),
        null,
    );

    for (const share of [
        { ...capturedShare, id: '../bad' },
        { ...capturedShare, mode: 'live' as const },
        { ...capturedShare, identityVersion: 2 as const },
        { ...capturedShare, refs: [ref, ref] },
        { ...capturedShare, refs: [{ ...ref, partIndex: -1 }] },
        { ...capturedShare, refs: [{ ...ref, contentVersion: null }] },
        { ...capturedShare, refs: [{ ...ref, version: NEW_CV }] },
        { ...capturedShare, refs: [{ ...ref, artifactDigest: 'c5' }] },
    ]) {
        assert.ok(shareTargets(share).every((target) => target.savedFileHref === undefined));
    }
    assert.deepEqual(shareTargets({ ...capturedShare, withdrawnParts: [2] }), []);
});

test('an archived file remains available on version_unknown and never offers replacement data', async () => {
    const target = shareTargets(capturedShare)[0]!;
    const next = [{ method: 'GET', href: `/v2/datasets/${NEW_SPEC}/versions/${NEW_CV}` }];

    for (const [status, code, savedFileHref] of [
        [404, 'version_unknown', '/s/OldS1234/download?part=2'],
        [404, 'not_found', undefined],
        [410, 'version_withdrawn', undefined],
        [410, 'version_replaced', undefined],
    ] as const) {
        const { calls, fetchImpl } = api(() => json(status, problemBody(status, code, { next })));
        const [opened] = await openVersions([target], { base: '', fetchImpl });
        assert.equal(opened?.facts, null);
        assert.ok(opened && 'failure' in opened);
        assert.equal(opened.savedFileHref, savedFileHref);
        assert.deepEqual(calls, [`GET /v2/datasets/${SPEC}/versions/${CV}`]);
    }
});

test('only an exact standalone version miss offers the protected version download', async () => {
    const link = openLinkOf(new URLSearchParams({ spec: SPEC, v: CV }));
    assert.ok(link?.kind === 'datasets');

    for (const [status, code, redirected, savedFileHref] of [
        [404, 'version_unknown', false, `/api/version-download/${SPEC}/${CV}`],
        [404, 'version_unknown', true, undefined],
        [404, 'not_found', false, undefined],
        [410, 'version_withdrawn', false, undefined],
        [410, 'version_expired', false, undefined],
    ] as const) {
        const { calls, fetchImpl } = api(() => {
            const response = json(
                status,
                problemBody(
                    status,
                    code,
                    savedFileHref
                        ? {
                              next: [{ method: 'GET', href: `/v2/datasets/${NEW_SPEC}` }],
                          }
                        : {},
                ),
            );
            return Object.defineProperty(response, 'redirected', { value: redirected });
        });
        const [opened] = await openVersions(link.targets, { base: '', fetchImpl });

        assert.ok(opened && 'failure' in opened);
        assert.equal(opened.savedFileHref, savedFileHref, code);
        assert.deepEqual(calls, [`GET /v2/datasets/${SPEC}/versions/${CV}`]);
    }

    const noCapture = {
        ...capturedShare,
        refs: [{ ...capturedShare.refs[0]!, artifactDigest: null }],
    };
    const { fetchImpl } = api(() => json(404, problemBody(404, 'version_unknown')));
    const [opened] = await openVersions(shareTargets(noCapture), { base: '', fetchImpl });
    assert.ok(opened && 'failure' in opened);
    assert.equal(opened.savedFileHref, undefined);
});
