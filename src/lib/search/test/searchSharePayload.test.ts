import assert from 'node:assert/strict';
import test from 'node:test';

import type { ShareRecord } from '../../chat/apisShares.ts';
import { searchShareOf, searchSharePayload } from '../searchSharePayload.ts';
import type { SearchSharePart } from '../searchShareRequest.ts';

const part = (partIndex: number, specId: string): SearchSharePart =>
    ({
        partIndex,
        variableText: `part ${partIndex}`,
        specId,
        identity: { variable: specId },
        entityGroups: null,
        operations: [],
        assumptions: [],
        definition: { spec_id: specId },
    }) as unknown as SearchSharePart;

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

test('a search share reads back as the search page read it from the old table', () => {
    const payload = searchSharePayload('aid to Kenya', [
        {
            part: part(0, 'spec_a'),
            captured: { specId: 'spec_a2', contentVersion: 'cv_1', artifactDigest: 'sha256:x' },
        },
        { part: part(1, 'spec_b'), captured: null },
    ]);

    // Stored under the old share_ref column names, as the export writes them.
    assert.deepEqual(payload.parts[0], {
        part_index: 0,
        spec_id: 'spec_a2',
        identity: { variable: 'spec_a' },
        entity_groups: null,
        variable_text: 'part 0',
        content_version: 'cv_1',
        artifact_digest: 'sha256:x',
        operations: [],
        assumptions: [],
        entry: null,
    });

    assert.deepEqual(searchShareOf(record({ ...payload, parts: payload.parts.toReversed() })), {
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

test('a part captured on the /v2 path stores its cv_ as version beside values the v1 doors read', () => {
    const cv = 'cv_0123456789abcdef0123456789abcdef';
    const payload = searchSharePayload('aid to Kenya', [
        {
            part: part(0, 'spec_a'),
            captured: {
                specId: 'spec_a',
                contentVersion: cv,
                artifactDigest: 'sha256:ab',
                version: cv,
            },
        },
    ]);

    assert.equal(payload.parts[0]!.version, cv);
    assert.equal(payload.parts[0]!.content_version, cv);
    assert.equal(payload.parts[0]!.artifact_digest, 'sha256:ab');

    const [ref] = searchShareOf(record(payload))!.refs;

    assert.equal(ref!.version, cv);
    assert.equal(ref!.contentVersion, cv);
    assert.equal(ref!.artifactDigest, 'sha256:ab');
});

test("a part's entry is stored and reads back, and a stored entry of another kind reads as none", () => {
    const entry = {
        entry_kind: 'identity',
        variable_text: 'aid',
        identity: { variable: 'spec_a' },
        asked: { window: 'latest', excluded_datasets: ['dataset/IATI'] },
    };
    const payload = searchSharePayload('aid', [
        { part: { ...part(0, 'spec_a'), entry } as unknown as SearchSharePart, captured: null },
        { part: part(1, 'spec_b'), captured: null },
    ]);

    assert.deepEqual(payload.parts[0].entry, entry);

    const placeholder = { entry_kind: 'placeholder', variable_text: 'aid', status: 'no_data' };
    const stored = {
        ...payload,
        parts: [payload.parts[0], { ...payload.parts[1], entry: placeholder }],
    };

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
    const payload = searchSharePayload('Aid', [{ part: part(1, 'spec_b'), captured: null }]);
    const share = searchShareOf({ ...record(payload), withdrawnParts: [0] });

    assert.deepEqual(share?.withdrawnParts, [0]);
    assert.deepEqual(
        share?.refs.map((ref) => ref.partIndex),
        [1],
    );
    assert.equal(searchShareOf({ ...record(payload), withdrawnParts: [1] }), null);
});
