import assert from 'node:assert/strict';
import test from 'node:test';

import type { ShareRecord } from '../../chat/apisShares.ts';
import { searchShareOf } from '../searchSharePayload.ts';

/** One part as a stored payload holds it. */
const part = (partIndex: number, specId: string, rest: Record<string, unknown> = {}) => ({
    part_index: partIndex,
    spec_id: specId,
    identity: { variable: specId },
    entity_groups: null,
    variable_text: `part ${partIndex}`,
    content_version: null,
    artifact_digest: null,
    operations: [],
    assumptions: [],
    entry: null,
    ...rest,
});

const payloadOf = (...parts: ReturnType<typeof part>[]) => ({ query: 'aid to Kenya', parts });

const record = (payload: unknown, mode: 'live' | 'snapshot' = 'snapshot'): ShareRecord => ({
    id: 'Ab3dEf7h',
    kind: 'search',
    mode,
    title: 'aid to Kenya',
    revision: 1,
    slots: [],
    payload,
    createdAt: '2026-10-28T10:00:00Z',
});

test('a stored search share reads back in part order', () => {
    const payload = payloadOf(
        part(1, 'spec_b'),
        part(0, 'spec_a2', {
            identity: { variable: 'spec_a' },
            content_version: 'cv_1',
            artifact_digest: 'sha256:x',
        }),
    );

    assert.deepEqual(searchShareOf(record(payload)), {
        id: 'Ab3dEf7h',
        mode: 'snapshot',
        query: 'aid to Kenya',
        createdAt: '2026-10-28T10:00:00Z',
        refs: [
            {
                partIndex: 0,
                variableText: 'part 0',
                specId: 'spec_a2',
                identity: { variable: 'spec_a' },
                entityGroups: null,
                operations: [],
                assumptions: [],
                entry: null,
                contentVersion: 'cv_1',
                artifactDigest: 'sha256:x',
            },
            {
                partIndex: 1,
                variableText: 'part 1',
                specId: 'spec_b',
                identity: { variable: 'spec_b' },
                entityGroups: null,
                operations: [],
                assumptions: [],
                entry: null,
                contentVersion: null,
                artifactDigest: null,
            },
        ],
    });
});

test('a part captured on the /v2 path reads its cv_ as version beside the v1 members', () => {
    const cv = 'cv_0123456789abcdef0123456789abcdef';
    const captured = { content_version: cv, artifact_digest: 'sha256:ab', version: cv };
    const [ref] = searchShareOf(record(payloadOf(part(0, 'spec_a', captured))))!.refs;

    assert.equal(ref!.version, cv);
    assert.equal(ref!.contentVersion, cv);
    assert.equal(ref!.artifactDigest, 'sha256:ab');
});

test("a part's stored entry reads back, and one of another kind reads as none", () => {
    const entry = {
        entry_kind: 'identity',
        variable_text: 'aid',
        identity: { variable: 'spec_a' },
        asked: { window: 'latest', excluded_datasets: ['dataset/IATI'] },
    };
    const placeholder = { entry_kind: 'placeholder', variable_text: 'aid', status: 'no_data' };
    const stored = payloadOf(
        part(0, 'spec_a', { entry }),
        part(1, 'spec_b', { entry: placeholder }),
    );

    assert.deepEqual(
        searchShareOf(record(stored, 'live'))?.refs.map((ref) => ref.entry),
        [entry, null],
    );
});

test('a share of another kind, or a payload with no parts, is no search share', () => {
    assert.equal(searchShareOf({ ...record({ parts: [] }), kind: 'canvas' }), null);
    assert.equal(searchShareOf(record({ query: 'q' })), null);
    assert.equal(searchShareOf(record({ parts: [{ part_index: 0 }] })), null);
    // A payload with no query reads the title, as the old table's rows did.
    assert.equal(searchShareOf(record({ parts: [] }, 'live'))?.query, 'aid to Kenya');
});

test('a withdrawn part keeps its original position without exposing its saved reference', () => {
    const payload = payloadOf(part(1, 'spec_b'));
    const share = searchShareOf({ ...record(payload), withdrawnParts: [0] });

    assert.deepEqual(share?.withdrawnParts, [0]);
    assert.deepEqual(
        share?.refs.map((ref) => ref.partIndex),
        [1],
    );
    assert.equal(searchShareOf({ ...record(payload), withdrawnParts: [1] }), null);
});
