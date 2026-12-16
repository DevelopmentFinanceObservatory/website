/**
 * A v2 answer's search share (versionShare.ts): the request it reads, and
 * the payload it stores, each part naming the dataset id the version's facts
 * name and the `cv_` read, which the share download and the search page read
 * back (searchShareOf, selectShareDownload).
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import type { ShareRecord } from '../../chat/apisShares.ts';
import { selectShareDownload } from '../shareDownload.ts';
import { searchShareOf } from '../searchSharePayload.ts';
import {
    createVersionShare,
    readVersionShareRequest,
    type VersionShareDeps,
} from '../versionShare.ts';

const SPEC = 'spec_0123456789abcdef0123456789abcdef';
const NEW_SPEC = 'spec_fedcba9876543210fedcba9876543210';
const CV = 'cv_0123456789abcdef0123456789abcdef';
const DEFINITION = { identity_version: 2, family: 'oda', shape: { measure: 'Amount' } };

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

    assert.deepEqual(calls, [`request ${SPEC}`, `define ${NEW_SPEC}`]);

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

    assert.deepEqual(calls, [`keep ${SPEC}`, `define ${NEW_SPEC}`]);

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
