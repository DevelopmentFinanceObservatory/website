import { asRecord } from '../asRecord.ts';
import type { ShareRecord } from '../chat/apisShares.ts';
import type { SearchShare, SearchShareRef } from './searchShare.ts';
import type { SearchSharePart } from './searchShareRequest.ts';

/**
 * A search share's payload in dfo-apis: `{query, parts}`, each part under the
 * column names of the website's `share_ref` rows (docs/share-export.md),
 * so a share made here and one imported from the website's table read back
 * alike. dfo-apis stores the payload as given and does not read it.
 *
 * No database or path-alias dependency, so `node --test` imports it.
 */

/** A stored part. `content_version` and `artifact_digest` are a snapshot's
 *  captured file, null for a live share and for a snapshot stored before
 *  digests were kept. `version` is the `/v2` version a snapshot captured,
 *  equal to `content_version`; a part captured on the v1 path has none. */
type StoredPart = {
    part_index: number;
    spec_id: string;
    identity: unknown;
    entity_groups: SearchShareRef['entityGroups'];
    variable_text: string | null;
    content_version: string | null;
    artifact_digest: string | null;
    operations: SearchShareRef['operations'];
    assumptions: SearchShareRef['assumptions'];
    entry: SearchShareRef['entry'];
    version?: string;
};

export type Captured = {
    specId: string;
    contentVersion: string;
    artifactDigest: string;
    version?: string;
};

/** The payload of a search share of `parts` in part order, each with the
 *  file a snapshot captured for it, or null for a live share. */
export const searchSharePayload = (
    query: string,
    parts: { part: SearchSharePart; captured: Captured | null }[],
): { query: string; parts: StoredPart[] } => ({
    query,
    parts: parts.map(({ part, captured }) => ({
        part_index: part.partIndex,
        spec_id: captured?.specId ?? part.specId,
        identity: part.identity,
        entity_groups: part.entityGroups ?? null,
        variable_text: part.variableText,
        content_version: captured?.contentVersion ?? null,
        artifact_digest: captured?.artifactDigest ?? null,
        operations: part.operations,
        assumptions: part.assumptions ?? null,
        entry: part.entry ?? null,
        ...(captured?.version ? { version: captured.version } : {}),
    })),
});

const textOrNull = (value: unknown): string | null => (typeof value === 'string' ? value : null);

const refOf = (raw: unknown): SearchShareRef | null => {
    const part = asRecord(raw);

    if (!part || !Number.isSafeInteger(part['part_index']) || typeof part['spec_id'] !== 'string') {
        return null;
    }

    return {
        partIndex: part['part_index'] as number,
        variableText: textOrNull(part['variable_text']),
        specId: part['spec_id'],
        identity: part['identity'],
        entityGroups: asRecord(part['entity_groups'])
            ? (part['entity_groups'] as SearchShareRef['entityGroups'])
            : null,
        operations: Array.isArray(part['operations'])
            ? (part['operations'] as SearchShareRef['operations'])
            : [],
        assumptions: Array.isArray(part['assumptions'])
            ? (part['assumptions'] as SearchShareRef['assumptions'])
            : null,
        // A share stored before shares kept the entry has none.
        entry:
            asRecord(part['entry'])?.['entry_kind'] === 'identity'
                ? (part['entry'] as SearchShareRef['entry'])
                : null,
        contentVersion: textOrNull(part['content_version']),
        artifactDigest: textOrNull(part['artifact_digest']),
        ...(typeof part['version'] === 'string' ? { version: part['version'] } : {}),
    };
};

/** The refs of stored `parts` in part order, or null when any part does
 *  not read. */
const refsOf = (parts: unknown): SearchShareRef[] | null => {
    if (!Array.isArray(parts)) {
        return null;
    }

    const refs = parts.map(refOf);

    return refs.some((ref) => ref === null)
        ? null
        : (refs as SearchShareRef[]).toSorted((a, b) => a.partIndex - b.partIndex);
};

/** A search share as the search page and its download read it, or null for
 *  a share of another kind or a payload that is not a search's. A v2
 *  answer's payload, marked `identity_version: 2` (versionShare.ts), reads
 *  with `identityVersion: 2`, so each reader takes it by its format: its
 *  `refs` are its `version_parts`, and its `parts`, the v1 snapshot form of
 *  the same versions, are `v1Refs`. */
export const searchShareOf = (record: ShareRecord): SearchShare | null => {
    const payload = asRecord(record.payload);

    if (record.kind !== 'search' || !payload) {
        return null;
    }

    const v2 = payload['identity_version'] === 2;
    const parts = refsOf(payload['parts']);
    const refs = v2 ? refsOf(payload['version_parts']) : parts;

    const withdrawn = record.withdrawnParts;
    if (!refs || !parts || [...refs, ...parts].some((ref) => withdrawn?.includes(ref.partIndex))) {
        return null;
    }

    return {
        id: record.id,
        mode: record.mode,
        query: textOrNull(payload['query']) ?? record.title ?? '',
        createdAt: record.createdAt,
        refs,
        ...(withdrawn?.length && { withdrawnParts: withdrawn }),
        ...(v2 ? { identityVersion: 2 as const, v1Refs: parts } : {}),
    };
};
