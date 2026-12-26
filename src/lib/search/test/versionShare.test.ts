/**
 * A v2 answer's search share (versionShare.ts): the request it reads, the
 * one create it sends the shares door as the end caller, the route 8 read
 * and second create a `version_required` refusal asks for, and the payload
 * dfo-apis writes, which the search page, the v1 page and the step 4
 * release read back (searchShareOf, fetchSearchShare).
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { createShare, type ShareRecord } from '../../chat/apisShares.ts';
import { sharedRefEntry } from '../datasetEntries.ts';
import { selectShareDownload } from '../shareDownload.ts';
import { searchShareOf } from '../searchSharePayload.ts';
import * as step4 from './fixtures/step4SharePayload.ts';
import { apisReplies, storedVersionReply } from '../../test/contractBodies.ts';

// The caller settings caller.ts reads at import, which versionShare.ts imports.
process.env.DFO_CALLER_PRINCIPAL = 'principal-secret';
process.env.CALLER_HMAC_KEY = 'caller-key';

const { accountCaller, CALLER_HEADER, CALLER_PRINCIPAL_HEADER } =
    await import('../../proxy/caller.ts');
const { createVersionShare, endCallerOf, readVersionShareRequest, versionShareDeps } =
    await import('../versionShare.ts');
const { fetchSearchShare, fetchSnapshotObservations } = await import('../searchClient.ts');

const BASE = 'https://apis.test';
const SPEC = 'spec_0123456789abcdef0123456789abcdef';
const OTHER_SPEC = 'spec_fedcba9876543210fedcba9876543210';
const CV = 'cv_0123456789abcdef0123456789abcdef';
const LATEST_CV = 'cv_ffffffffffffffffffffffffffffffff';
const DIGEST = `sha256:${'c5'.repeat(32)}`;
const SHARE_ID = 'Ab12Cd34';

type Sent = { url: string; method: string; headers: Headers; body: unknown };

/** A counting fetch: each request recorded, each answered by `answer`. */
const countingFetch = (answer: (sent: Sent, index: number) => Response) => {
    const sent: Sent[] = [];
    const fetchImpl = apisReplies(async (input: string | URL | Request, init?: RequestInit) => {
        const call = {
            url: String(input),
            method: init?.method ?? 'GET',
            headers: new Headers(init?.headers),
            body: typeof init?.body === 'string' ? JSON.parse(init.body) : null,
        };

        sent.push(call);

        return answer(call, sent.length - 1);
    });

    return { sent, fetchImpl };
};

const created = (sent: Sent) =>
    Response.json(
        { id: SHARE_ID, write_token: (sent.body as { write_token: string }).write_token },
        { status: 201 },
    );
const versionRequired = () =>
    Response.json(
        { code: 'version_required', pointer: '/answer/parts/0/version', retryable: false },
        { status: 409 },
    );

/** dfo-apis' refusal of a live part whose dataset has no version. */
const frameUnknown = () =>
    Response.json(
        { code: 'frame_unavailable', retryable: false, cause: { code: 'unknown' } },
        { status: 404 },
    );

/** createVersionShare's deps over `fetchImpl`, naming the caller of
 *  `incoming` for `userId`, as createSearchVersionShare builds them. */
const depsOver = (
    fetchImpl: typeof fetch,
    {
        incoming = new Headers({ 'x-forwarded-for': '203.0.113.7' }),
        userId = null as string | null,
    } = {},
) => {
    const nameCaller = endCallerOf(incoming, userId);

    return versionShareDeps({
        base: BASE,
        fetchImpl,
        nameCaller,
        deadlineMs: 1_000,
        makeShare: (body) => createShare({ base: BASE, fetch: fetchImpl, nameCaller }, body),
    });
};

test('a share request names each part by its dataset id and drawn version, and a bad one reads as null', () => {
    const body = {
        identity_version: 2,
        mode: 'snapshot',
        query: ' aid ',
        parts: [
            { partIndex: 0, dataset: SPEC, question: 'aid', version: CV },
            { partIndex: 1, dataset: SPEC, question: null },
        ],
    };

    assert.deepEqual(readVersionShareRequest(body), {
        mode: 'snapshot',
        query: 'aid',
        parts: [
            { partIndex: 0, dataset: SPEC, question: 'aid', version: CV },
            { partIndex: 1, dataset: SPEC, question: null, version: null },
        ],
    });

    for (const bad of [
        { ...body, mode: 'forever' },
        { ...body, parts: [] },
        { ...body, parts: [body.parts[0], body.parts[0]] },
        { ...body, parts: [{ partIndex: -1, dataset: SPEC }] },
        { ...body, parts: [{ partIndex: Number.MAX_SAFE_INTEGER + 1, dataset: SPEC }] },
        { ...body, parts: [{ partIndex: 0, dataset: 'ops_1' }] },
        { ...body, parts: [{ partIndex: 0, dataset: SPEC, version: 'ocv_1' }] },
        { ...body, query: '' },
    ]) {
        assert.equal(readVersionShareRequest(bad), null, JSON.stringify(bad));
    }
});

for (const mode of ['live', 'snapshot'] as const) {
    test(`a ${mode} share is one create naming the answer, with no v1 resolve and no payload`, async () => {
        const { sent, fetchImpl } = countingFetch(created);

        const made = await createVersionShare(
            {
                mode,
                query: 'aid',
                parts: [
                    { partIndex: 1, dataset: OTHER_SPEC, question: 'debt', version: CV },
                    { partIndex: 0, dataset: SPEC, question: null, version: CV },
                ],
            },
            depsOver(fetchImpl),
        );

        assert.equal(made.id, SHARE_ID);

        assert.equal(sent.filter(({ url }) => url.includes('/api/search/resolve')).length, 0);
        assert.deepEqual(
            sent.map(({ method, url }) => `${method} ${url}`),
            [`POST ${BASE}/api/presentation/shares`],
        );

        const body = { ...(sent[0]!.body as Record<string, unknown>) };

        assert.match(String(body['write_token']), /^shw_/);
        delete body['write_token'];

        assert.deepEqual(body, {
            kind: 'search',
            latest: mode === 'live',
            title: 'aid',
            cards: [],
            answer: {
                query: 'aid',
                parts: [
                    { part_index: 0, dataset: SPEC, question: null, version: CV },
                    { part_index: 1, dataset: OTHER_SPEC, question: 'debt', version: CV },
                ],
            },
        });
    });
}

test('a long Unicode answer keeps the whole query and sends a title of 300 code points', async () => {
    const prefix = `${'a'.repeat(299)}😀`;
    const query = `${prefix}${'é'.repeat(198)}😀b`;
    const request = readVersionShareRequest({
        mode: 'snapshot',
        query,
        parts: [{ partIndex: 7, dataset: SPEC, question: query, version: CV }],
    });
    assert.ok(request);

    const { sent, fetchImpl } = countingFetch(created);
    await createVersionShare(request, depsOver(fetchImpl));

    assert.equal(sent.length, 1);
    assert.deepEqual(sent[0]!.body, {
        kind: 'search',
        latest: false,
        title: prefix,
        cards: [],
        answer: {
            query,
            parts: [{ part_index: 7, dataset: SPEC, question: query, version: CV }],
        },
        write_token: (sent[0]!.body as Record<string, unknown>)['write_token'],
    });
});

for (const [mode, refusal] of [
    ['snapshot', versionRequired],
    ['live', frameUnknown],
] as const) {
    test(`a ${mode} share refused for a missing version reads route 8 once per dataset and creates once more`, async () => {
        const { sent, fetchImpl } = countingFetch((call, index) => {
            if (call.url.endsWith('/versions')) {
                return storedVersionReply({ id: LATEST_CV, dataset: SPEC });
            }

            return index === 0 ? refusal() : created(call);
        });

        await createVersionShare(
            {
                mode,
                query: 'aid',
                parts: [
                    { partIndex: 0, dataset: SPEC, question: 'aid', version: null },
                    { partIndex: 1, dataset: SPEC, question: 'debt', version: null },
                    { partIndex: 2, dataset: OTHER_SPEC, question: null, version: CV },
                ],
            },
            depsOver(fetchImpl),
        );

        assert.deepEqual(
            sent.map(({ method, url }) => `${method} ${url}`),
            [
                `POST ${BASE}/api/presentation/shares`,
                `POST ${BASE}/v2/datasets/${SPEC}/versions`,
                `POST ${BASE}/api/presentation/shares`,
            ],
        );
        // Each part takes the version and the id of the dataset ref the facts name.
        assert.deepEqual(
            (
                sent[2]!.body as { answer: { parts: { dataset: string; version?: string }[] } }
            ).answer.parts.map(({ dataset, version }) => [dataset, version]),
            [
                [SPEC, LATEST_CV],
                [SPEC, LATEST_CV],
                [OTHER_SPEC, CV],
            ],
        );
    });
}

test('a live share that names every version is not sent again when a frame is unavailable', async () => {
    const { sent, fetchImpl } = countingFetch(frameUnknown);

    await assert.rejects(
        createVersionShare(
            {
                mode: 'live',
                query: 'aid',
                parts: [{ partIndex: 0, dataset: SPEC, question: null, version: CV }],
            },
            depsOver(fetchImpl),
        ),
        { code: 'frame_unavailable' },
    );
    assert.equal(sent.length, 1);
});

test('a second version_required rejects with its code, so the create is retried once only', async () => {
    const { sent, fetchImpl } = countingFetch((call) =>
        call.url.endsWith('/versions')
            ? storedVersionReply({ id: LATEST_CV, dataset: SPEC })
            : versionRequired(),
    );

    await assert.rejects(
        createVersionShare(
            {
                mode: 'snapshot',
                query: 'aid',
                parts: [{ partIndex: 0, dataset: SPEC, question: null, version: null }],
            },
            depsOver(fetchImpl),
        ),
        { code: 'version_required' },
    );
    assert.equal(sent.length, 3);
});

for (const [who, userId] of [
    ['a signed-in', 'user-1'],
    ['a guest', null],
] as const) {
    test(`every server-side call of ${who} share names the end caller`, async () => {
        const { sent, fetchImpl } = countingFetch((call, index) => {
            if (call.url.endsWith('/versions')) {
                return storedVersionReply({ id: LATEST_CV, dataset: SPEC });
            }

            return index === 0 ? versionRequired() : created(call);
        });

        await createVersionShare(
            {
                mode: 'snapshot',
                query: 'aid',
                parts: [{ partIndex: 0, dataset: SPEC, question: null, version: null }],
            },
            depsOver(fetchImpl, { userId }),
        );

        assert.equal(sent.length, 3);

        for (const call of sent) {
            assert.equal(call.headers.get(CALLER_PRINCIPAL_HEADER), 'principal-secret', call.url);
            assert.equal(call.headers.get('x-dfo-surface'), 'website', call.url);

            const caller = call.headers.get(CALLER_HEADER);

            if (userId) {
                assert.equal(caller, accountCaller(userId), call.url);
            } else {
                assert.match(caller ?? '', /^ip:[0-9a-f]{32}$/, call.url);
            }
        }
    });
}

/** The payload dfo-apis stores for a share of one part on `SPEC` at `CV`. */
const storedPayload = (mode: 'live' | 'snapshot') => {
    const snapshot = mode === 'snapshot';
    const part = {
        part_index: 0,
        spec_id: SPEC,
        entity_groups: null,
        variable_text: 'aid',
        operations: [],
        assumptions: null,
        entry: null,
    };

    return {
        identity_version: 2,
        query: 'aid to Kenya',
        version_parts: [
            {
                ...part,
                identity: { identity_version: 2, family: 'oda' },
                content_version: snapshot ? CV : null,
                artifact_digest: snapshot ? DIGEST : null,
                ...(snapshot ? { version: CV } : {}),
            },
        ],
        parts: [
            {
                ...part,
                identity: {
                    identity_version: 'spec1',
                    shape: { kind: 'statvar_schema' },
                    slots: [],
                    requested_window: { kind: 'all' },
                },
                content_version: CV,
                artifact_digest: DIGEST,
                version: CV,
            },
        ],
    };
};

const record = (mode: 'live' | 'snapshot'): ShareRecord =>
    ({
        id: SHARE_ID,
        kind: 'search',
        mode,
        title: 'aid to Kenya',
        createdAt: '2026-12-17T00:00:00Z',
        payload: storedPayload(mode),
    }) as ShareRecord;

for (const mode of ['live', 'snapshot'] as const) {
    test(`the ${mode} payload dfo-apis writes opens on the v2 page, the v1 page and the step 4 release`, () => {
        const share = searchShareOf(record(mode))!;
        const v1Form = { specId: SPEC, contentVersion: CV, version: CV, artifactDigest: DIGEST };

        assert.equal(share.identityVersion, 2);
        assert.equal(share.refs[0]?.specId, SPEC);
        assert.equal(share.refs[0]?.version, mode === 'snapshot' ? CV : undefined);
        assert.partialDeepStrictEqual(share.v1Refs?.[0], v1Form);
        // The step 4 reader knows only `parts`: the same version, in v1 form.
        assert.partialDeepStrictEqual(step4.searchShareOf(record(mode))?.refs[0], v1Form);
        assert.equal(selectShareDownload({ share, query: new URLSearchParams() }).kind, mode);
    });
}

test("an edited v2 snapshot reopens the captured version's rows with the versions switch off", async (t) => {
    // The edit drew the part on another dataset, at a version older than its latest.
    const edited = record('snapshot');
    const payload = edited.payload as ReturnType<typeof storedPayload>;

    for (const part of [...payload.version_parts, ...payload.parts]) {
        part.spec_id = OTHER_SPEC;
    }

    const rows = { observations: [{ entity: 'KEN', date: '2024', value: 1 }] };
    const { sent, fetchImpl } = countingFetch(({ url }) =>
        url.startsWith('/api/share/')
            ? Response.json(searchShareOf(edited))
            : url === `/api/legacy-search/datasets/${OTHER_SPEC}/${CV}/observations`
              ? Response.json(rows)
              : new Response(null, { status: 404 }),
    );

    t.mock.method(globalThis, 'fetch', apisReplies(fetchImpl));

    // V2_VERSIONS_ENABLED off: the v1 page opens the share (fetchSearchShare).
    const opened = (await fetchSearchShare(SHARE_ID))!;

    assert.equal(opened.mode, 'snapshot');
    assert.deepEqual(
        opened.refs.map(({ specId, contentVersion }) => [specId, contentVersion]),
        [[OTHER_SPEC, CV]],
    );
    assert.deepEqual(
        await fetchSnapshotObservations(opened.refs[0]!.specId, opened.refs[0]!.contentVersion!),
        rows,
    );
    assert.equal(sent.length, 2);
});

test('the v1 page replays only the compatible parts of a mixed snapshot', async (t) => {
    const share = searchShareOf(record('snapshot'))!;
    const base = { ...share.v1Refs![0]!, partIndex: 7, variableText: null };
    const derived = { ...base, partIndex: 2, identity: { inputs: {}, steps: [] } };
    const versioned = { ...base, partIndex: 5, identity: { identity_version: 2, shape: {} } };
    const storedEntry = {
        ...base,
        partIndex: 6,
        entry: { ...sharedRefEntry(base), variable_text: 'aid', identity: derived.identity },
    };
    const incompatible = [derived, versioned, storedEntry];
    const replies = [
        { ...share, v1Refs: [...incompatible, base] },
        { ...share, v1Refs: incompatible },
    ];
    t.mock.method(globalThis, 'fetch', async () => Response.json(replies.shift()));

    const opened = await fetchSearchShare(SHARE_ID);

    assert.deepEqual(
        opened?.refs.map((ref) => ref.partIndex),
        [7],
    );
    assert.deepEqual(opened?.refs.map(sharedRefEntry), [
        { entry_kind: 'identity', identity: base.identity, variable_text: share.query },
    ]);
    assert.equal(await fetchSearchShare(SHARE_ID), null);
});
