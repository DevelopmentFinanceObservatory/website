import { asRecord } from '../asRecord.ts';
import type { ShareRecord } from '../chat/apisShares.ts';
import type { SearchShare, SearchShareRef } from './searchShare.ts';

/**
 * A search share's payload in dfo-apis: `{query, parts}`, each part under the
 * column names of the website's `share_ref` rows (docs/share-export.md),
 * so a share made here and one imported from the website's table read back
 * alike. dfo-apis stores the payload as given and does not read it.
 *
 * No database or path-alias dependency, so `node --test` imports it.
 */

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
