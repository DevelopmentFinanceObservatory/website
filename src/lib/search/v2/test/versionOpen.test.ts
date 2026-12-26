/**
 * The search page's links on the `/v2` version path (versionOpen.ts): which
 * link a URL names, the versions a share opens, the id map's answers to old
 * ids, the download links a version offers, and a v2 answer's share body.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { downloadFailureMessage } from '../../downloadMessage.ts';
import { readVersionShareRequest } from '../../versionShare.ts';
import {
    datasetLinkHref,
    factsTable,
    latestFileHref,
    openLinkOf,
    openVersion,
    openVersions,
    postVersionShare,
    seriesRows,
    shareTargets,
    sharedVersionParts,
    versionDownloads,
    versionFailureText,
    versionShareBody,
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
        targets: [{ partIndex: 0, dataset: SPEC, version: CV, question: null, exact: true }],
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
    const opened = await openVersion(
        { partIndex: 0, dataset: SPEC, version: CV, question: 'aid' },
        { base: '', fetchImpl },
    );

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

test("a part's download requests the latest version and opens the file the facts list", async () => {
    const { calls, fetchImpl } = api(() =>
        storedVersionReply({ id: CV, dataset: SPEC, files: files(SPEC, CV) }),
    );

    assert.equal(
        await latestFileHref(SPEC, 'xlsx', { base: '', fetchImpl }),
        `/v2/datasets/${SPEC}/versions/${CV}/data?format=xlsx`,
    );
    assert.deepEqual(calls, [`POST /v2/datasets/${SPEC}/versions`]);
    await assert.rejects(latestFileHref(SPEC, 'bundle', { base: '', fetchImpl }), {
        code: 'file_pending',
    });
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
        [
            "today's builds are used",
            after(40_000, 'allowance_exhausted'),
            "today's builds are used. Try again tomorrow.",
        ],
        ['All used.', { ...retry, code: 'allowance_exhausted' }, 'All used. Try again tomorrow.'],
        ['The store failed.', { retryable: false }, 'The store failed.'],
        ['writing failed; retry', retry, 'writing failed; retry.'],
        ['Not ready. Try again in 30 seconds.', retry, 'Not ready. Try again in 30 seconds.'],
        ['Ask again once one has started.', retry, 'Ask again once one has started.'],
    ] as const) {
        const error = Object.assign(new Error(message), fields);

        assert.equal(versionFailureText(error), said);
        assert.equal(downloadFailureMessage(error), said);
    }
});

test('the facts give the series rows and the preview table', () => {
    assert.deepEqual(
        seriesRows({
            series: [
                {
                    label: 'Chad',
                    unit: 'Year',
                    first: { period: '1990', value: 214.8 },
                    latest: { period: '2023', value: 103.3 },
                },
            ],
        }),
        [{ label: 'Chad', unit: 'Years', points: '1990–2023', latest: '103.3 (2023)' }],
    );
    assert.deepEqual(factsTable({ preview: [{ period: '1990', place: 'Chad', value: 214.8 }] }), {
        columns: ['period', 'place', 'value'],
        rows: [['1990', 'Chad', '214.8']],
    });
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
            [SPEC]: { phase: 'ready', version: CV, dataset: MAPPED, rows: { items: [] } },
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

test('a saved link never substitutes latest or a replacement without a choice', async () => {
    const target = { partIndex: 0, dataset: SPEC, version: CV, question: null, exact: true };
    for (const [status, code, href] of [
        [404, 'version_unknown', `/v2/datasets/${NEW_SPEC}`],
        [410, 'version_replaced', `/v2/datasets/${NEW_SPEC}/versions/${NEW_CV}`],
    ] as const) {
        const { calls, fetchImpl } = api(() =>
            json(
                status,
                problemBody(status, code, {
                    next: [{ method: 'GET', href }],
                }),
            ),
        );
        const [opened] = await openVersions([target], { base: '', fetchImpl });
        assert.deepEqual(calls, [`GET /v2/datasets/${SPEC}/versions/${CV}`]);
        assert.equal(opened?.facts, null);
        assert.ok(opened && 'alternative' in opened && opened.alternative);
    }
});

test('an unredirected wrong pair is not an exact saved version', async () => {
    const target = { partIndex: 0, dataset: SPEC, version: CV, question: null, exact: true };
    const { fetchImpl } = api(() => json(200, versionFacts({ id: NEW_CV, dataset: NEW_SPEC })));
    const [opened] = await openVersions([target], { base: '', fetchImpl });
    assert.equal(opened?.facts, null);
    assert.equal(
        opened && 'failure' in opened && opened.failure,
        'The saved version is unavailable.',
    );
});

test('a pinned redirect is checked against the pair in the final URL', async () => {
    const target = { partIndex: 0, dataset: SPEC, version: CV, question: null, exact: true };
    const redirected = (dataset: string, version: string) => {
        const response = json(200, versionFacts({ id: version, dataset }));
        Object.defineProperties(response, {
            redirected: { value: true },
            url: { value: `https://apis.test/v2/datasets/${NEW_SPEC}/versions/${NEW_CV}` },
        });
        return response;
    };
    const opened = await openVersion(target, {
        base: 'https://apis.test',
        fetchImpl: api(() => redirected(NEW_SPEC, NEW_CV)).fetchImpl,
    });
    assert.equal(opened.facts.id, NEW_CV);
    const [wrong] = await openVersions([target], {
        base: 'https://apis.test',
        fetchImpl: api(() => redirected(SPEC, CV)).fetchImpl,
    });
    assert.equal(wrong?.facts, null);
});

test('a snapshot without a valid saved version does not build latest', async () => {
    const [target] = shareTargets({
        id: 's',
        mode: 'snapshot',
        query: '',
        refs: [{ partIndex: 0, variableText: null, specId: SPEC, contentVersion: null }],
    });
    assert.ok(target);
    const { calls, fetchImpl } = api(() => {
        throw new Error('must not fetch');
    });
    const [result] = await openVersions([target], { base: '', fetchImpl });
    assert.equal(result?.facts, null);
    assert.deepEqual(calls, []);
});

test('a withdrawn saved version never follows a purported alternative', async () => {
    const target = { partIndex: 0, dataset: SPEC, version: CV, question: null, exact: true };
    const { calls, fetchImpl } = api(() =>
        json(
            410,
            problemBody(410, 'version_withdrawn', {
                next: [{ method: 'GET', href: `/v2/datasets/${NEW_SPEC}/versions/${NEW_CV}` }],
            }),
        ),
    );
    const [opened] = await openVersions([target], { base: '', fetchImpl });
    assert.deepEqual(calls, [`GET /v2/datasets/${SPEC}/versions/${CV}`]);
    assert.equal(opened?.facts, null);
    assert.equal(opened && 'failure' in opened && opened.failure, null);
    assert.equal(opened && 'alternative' in opened, false);
});

test('a malformed or non-GET fallback is never offered for a saved link', async () => {
    const target = { partIndex: 0, dataset: SPEC, version: CV, question: null, exact: true };
    for (const next of [
        { method: 'GET', href: `/v2/datasets/${NEW_SPEC}/versions/${NEW_CV}/data` },
        { method: 'POST', href: `/v2/datasets/${NEW_SPEC}`, body: {} },
        { method: 'GET', href: 'https://other.invalid/v2/datasets/spec_wrong' },
    ]) {
        const { fetchImpl } = api(() =>
            json(404, problemBody(404, 'version_unknown', { next: [next] })),
        );
        const [opened] = await openVersions([target], { base: '', fetchImpl });
        assert.equal(opened?.facts, null);
        assert.equal(opened && 'alternative' in opened, false);
    }
});

test('a redirected saved version from another origin is refused', async () => {
    const target = { partIndex: 0, dataset: SPEC, version: CV, question: null, exact: true };
    const response = json(200, versionFacts({ id: NEW_CV, dataset: NEW_SPEC }));
    Object.defineProperties(response, {
        redirected: { value: true },
        url: { value: `https://other.invalid/v2/datasets/${NEW_SPEC}/versions/${NEW_CV}` },
    });
    const { fetchImpl } = api(() => response);
    const [opened] = await openVersions([target], { base: 'https://apis.test', fetchImpl });
    assert.equal(opened?.facts, null);
});

test('a share with a checked snapshot pair refuses a second redirect and unrelated file links', async () => {
    const [target] = shareTargets({
        id: 'OldS1234',
        mode: 'snapshot',
        query: '',
        canonicalSnapshot: true,
        refs: [{ partIndex: 0, variableText: null, specId: SPEC, contentVersion: CV }],
    });
    assert.ok(target);
    const response = storedVersionReply({ id: NEW_CV, dataset: NEW_SPEC });
    Object.defineProperties(response, {
        redirected: { value: true },
        url: { value: `https://apis.test/v2/datasets/${NEW_SPEC}/versions/${NEW_CV}` },
    });
    const calls: [string, RequestRedirect | undefined][] = [];
    const [opened] = await openVersions([target], {
        base: 'https://apis.test',
        fetchImpl: apisReplies(async (input, init) => {
            calls.push([String(input), init?.redirect]);
            return response;
        }),
    });
    assert.deepEqual(calls, [[`https://apis.test/v2/datasets/${SPEC}/versions/${CV}`, 'error']]);
    assert.equal(opened?.facts, null);
    assert.deepEqual(
        versionDownloads({ files: files(NEW_SPEC, NEW_CV) }, { dataset: SPEC, version: CV }),
        [],
    );
    assert.ok(
        versionDownloads({ files: files(SPEC, CV) }, { dataset: SPEC, version: CV }).length > 0,
    );
});
