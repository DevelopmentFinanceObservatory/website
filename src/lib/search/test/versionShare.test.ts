/**
 * A v2 answer's search share (versionShare.ts): the request it reads, and
 * the payload it stores, each part naming the dataset id the version's facts
 * name and the `cv_` read, which the share download and the search page read
 * back (searchShareOf, selectShareDownload).
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import type { ShareRecord } from '../../chat/apisShares.ts';
import { normalizeResponse } from '../searchClient.ts';
import { selectShareDownload, versionSnapshot } from '../shareDownload.ts';
import { searchSharePayload, searchShareOf } from '../searchSharePayload.ts';
import { resolutionShareParts } from '../searchShareRequest.ts';
import {
    createVersionShare,
    readVersionShareRequest,
    type VersionShareDeps,
} from '../versionShare.ts';
import { fixtures } from './fixtures/index.ts';
import * as step4 from './fixtures/step4SharePayload.ts';

const SPEC = 'spec_0123456789abcdef0123456789abcdef';
const NEW_SPEC = 'spec_fedcba9876543210fedcba9876543210';
const CV = 'cv_0123456789abcdef0123456789abcdef';
const DEFINITION = { identity_version: 2, family: 'oda', shape: { measure: 'Amount' } };
// The v1 answer to the shared question: a recorded resolve body's definite
// parts, as the v1 page shares them.
const V1_PARTS = resolutionShareParts(normalizeResponse(fixtures['definite-rank-operation']));

const deps = () => {
    const calls: string[] = [];
    let stored: Parameters<VersionShareDeps['makeShare']>[0] | null = null;
    const made: VersionShareDeps = {
        requestVersion: async (dataset) => {
            calls.push(`request ${dataset}`);

            // A mapped id: the facts name the identity version 2 dataset.
            return { id: CV, dataset: NEW_SPEC };
        },
        keepVersion: async (dataset) => {
            calls.push(`keep ${dataset}`);

            return {
                specId: NEW_SPEC,
                contentVersion: CV,
                artifactDigest: `sha256:${'c5'.repeat(32)}`,
                version: CV,
            };
        },
        readDefinition: async (dataset) => {
            calls.push(`define ${dataset}`);

            return dataset === NEW_SPEC ? DEFINITION : null;
        },
        resolveV1: async (query) => {
            calls.push(`v1 ${query}`);

            return V1_PARTS;
        },
        makeShare: async (body) => {
            stored = body;

            return { id: 'abc' };
        },
    };

    return { calls, made, stored: () => stored };
};

const record = (body: { latest: boolean; payload: unknown }): ShareRecord =>
    ({
        id: 'abc',
        kind: 'search',
        mode: body.latest ? 'live' : 'snapshot',
        title: 'aid',
        createdAt: '2026-12-15T00:00:00Z',
        payload: body.payload,
    }) as ShareRecord;

test('a share request names each part by its dataset id, and a bad one reads as null', () => {
    const body = {
        identity_version: 2,
        mode: 'live',
        query: ' aid ',
        parts: [{ partIndex: 0, dataset: SPEC, question: 'aid' }],
    };

    assert.deepEqual(readVersionShareRequest(body), {
        mode: 'live',
        query: 'aid',
        parts: [{ partIndex: 0, dataset: SPEC, question: 'aid' }],
    });

    for (const bad of [
        { ...body, mode: 'forever' },
        { ...body, parts: [] },
        { ...body, parts: [...body.parts, ...body.parts] },
        { ...body, parts: [{ partIndex: -1, dataset: SPEC }] },
        { ...body, parts: [{ partIndex: Number.MAX_SAFE_INTEGER + 1, dataset: SPEC }] },
        { ...body, parts: [{ partIndex: 0, dataset: 'ops_1' }] },
        { ...body, query: '' },
    ]) {
        assert.equal(readVersionShareRequest(bad), null, JSON.stringify(bad));
    }
});

test('a live share stores the dataset id and cv_ route 8 answers, read once per dataset', async () => {
    const { calls, made, stored } = deps();

    await createVersionShare(
        {
            mode: 'live',
            query: 'aid',
            parts: [
                { partIndex: 1, dataset: SPEC, question: 'debt' },
                { partIndex: 0, dataset: SPEC, question: 'aid' },
            ],
        },
        made,
    );

    assert.deepEqual(calls.toSorted(), [`define ${NEW_SPEC}`, `request ${SPEC}`, 'v1 aid']);

    const share = searchShareOf(record(stored()!));

    assert.equal(share?.identityVersion, 2);
    assert.deepEqual(
        share?.refs.map(({ partIndex, specId, version, contentVersion, identity }) => ({
            partIndex,
            specId,
            version,
            contentVersion,
            identity,
        })),
        [
            {
                partIndex: 0,
                specId: NEW_SPEC,
                version: CV,
                contentVersion: CV,
                identity: DEFINITION,
            },
            {
                partIndex: 1,
                specId: NEW_SPEC,
                version: CV,
                contentVersion: CV,
                identity: DEFINITION,
            },
        ],
    );
});

test('a snapshot share keeps the version, and its download reads that version', async () => {
    const { calls, made, stored } = deps();

    await createVersionShare(
        {
            mode: 'snapshot',
            query: 'aid',
            parts: [{ partIndex: 0, dataset: SPEC, question: null }],
        },
        made,
    );

    assert.deepEqual(calls.toSorted(), [`define ${NEW_SPEC}`, `keep ${SPEC}`]);

    const share = searchShareOf(record(stored()!))!;
    const target = selectShareDownload({ share, query: new URLSearchParams() });

    assert.equal(target.kind, 'snapshot');
    assert.equal(target.kind === 'snapshot' && target.specId, NEW_SPEC);
    assert.equal(target.kind === 'snapshot' && target.version, CV);
});

test('a dataset with no stored definition stores no share, so no part has a null identity', async () => {
    const { made, stored } = deps();

    await assert.rejects(
        createVersionShare(
            {
                mode: 'live',
                query: 'aid',
                parts: [{ partIndex: 0, dataset: SPEC, question: null }],
            },
            { ...made, requestVersion: async () => ({ id: CV, dataset: SPEC }) },
        ),
        /no stored definition/,
    );
    assert.equal(stored(), null);
});

test('the step 4 release opens a live v2 share as a live share of the v1 answer', async () => {
    const { made, stored } = deps();

    await createVersionShare(
        { mode: 'live', query: 'aid', parts: [{ partIndex: 0, dataset: SPEC, question: 'aid' }] },
        made,
    );

    const written = record(stored()!);
    const v1Share = record({
        latest: true,
        payload: searchSharePayload(
            'aid',
            V1_PARTS.map((part) => ({ part, captured: null })),
        ),
    });
    const opened = step4.searchShareOf(written);

    assert.ok(V1_PARTS.length > 0);
    assert.deepEqual(opened?.refs, step4.searchShareOf(v1Share)?.refs);
    assert.equal(opened?.refs[0]?.specId, V1_PARTS[0]!.specId);
    assert.notEqual(opened?.refs[0]?.identity, DEFINITION);

    const share = searchShareOf(written)!;

    assert.equal(share.refs[0]?.specId, NEW_SPEC);
    assert.deepEqual(share.v1Refs, searchShareOf(v1Share)?.refs);
});

for (const answer of ['different', 'empty', 'failed'] as const) {
    test(`a snapshot keeps edited parts on rollback even when the v1 answer would be ${answer}`, async (t) => {
        const { made, stored } = deps();
        const resolve = t.mock.fn(async () => {
            if (answer === 'failed') throw new Error('the v1 resolve answered 503');

            return answer === 'empty' ? [] : V1_PARTS;
        });
        const edited = { identity_version: 2, family: 'debt', shape: { measure: 'Stock' } };
        const digest = `sha256:${'ab'.repeat(32)}`;
        const version = 'cv_1234';

        await createVersionShare(
            {
                mode: 'snapshot',
                query: 'aid',
                parts: [
                    { partIndex: 7, dataset: NEW_SPEC, question: null },
                    { partIndex: 2, dataset: SPEC, question: 'aid' },
                ],
            },
            {
                ...made,
                resolveV1: resolve,
                keepVersion: async (dataset) =>
                    dataset === NEW_SPEC
                        ? {
                              specId: NEW_SPEC,
                              contentVersion: version,
                              version,
                              artifactDigest: digest,
                          }
                        : {
                              specId: SPEC,
                              contentVersion: CV,
                              version: CV,
                              artifactDigest: `sha256:${'cd'.repeat(32)}`,
                          },
                readDefinition: async (dataset) => (dataset === NEW_SPEC ? edited : DEFINITION),
            },
        );

        const written = record(JSON.parse(JSON.stringify(stored())));
        const current = searchShareOf(written)!;
        const previous = step4.searchShareOf(written)!;

        assert.equal(current.refs[1]?.variableText, null);
        assert.deepEqual(previous.refs, [
            current.refs[0],
            { ...current.refs[1], variableText: 'aid' },
        ]);
        assert.deepEqual(current.v1Refs, previous.refs);
        assert.deepEqual(
            previous.refs.map((ref) => ref.partIndex),
            [2, 7],
        );
        assert.deepEqual(previous.refs[1]?.identity, edited);
        assert.equal(previous.refs[1]?.variableText, 'aid');
        for (const share of [previous, current]) {
            const target = selectShareDownload({ share, query: new URLSearchParams('part=7') });

            assert.deepEqual(versionSnapshot(target, true), {
                specId: NEW_SPEC,
                version,
                artifactDigest: digest,
            });
            assert.equal(
                selectShareDownload({ share, query: new URLSearchParams() }).kind,
                'refused',
            );
        }
        assert.equal(resolve.mock.callCount(), 0);
    });
}

test('a v1 resolve that fails still stores the share, with no v1 parts, and logs why', async (t) => {
    const { made, stored } = deps();
    const logged = t.mock.method(console, 'error', () => {});

    made.resolveV1 = async () => {
        throw new Error('the v1 resolve answered 503');
    };

    assert.deepEqual(
        await createVersionShare(
            {
                mode: 'live',
                query: 'aid',
                parts: [{ partIndex: 0, dataset: SPEC, question: 'aid' }],
            },
            made,
        ),
        { id: 'abc' },
    );

    const share = searchShareOf(record(stored()!))!;

    assert.equal(share.identityVersion, 2);
    assert.equal(share.refs[0]?.specId, NEW_SPEC);
    assert.equal(share.refs[0]?.contentVersion, CV);
    assert.deepEqual(share.v1Refs, []);
    assert.equal(logged.mock.callCount(), 1);
});
