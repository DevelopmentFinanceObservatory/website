/**
 * The step 4 release's share reader, src/lib/search/searchSharePayload.ts at
 * origin/cc/step-4-website-v2 (d9f2155e), with only its import paths moved to
 * this directory. versionShare.test.ts opens the shares this release writes
 * through it, as a site rolled back to step 4 would.
 */
import { asRecord } from '../../../asRecord.ts';
import type { ShareRecord } from '../../../chat/apisShares.ts';
import type { SearchShare, SearchShareRef } from '../../searchShare.ts';
import type { Assumption, DatasetIdentityEntry, EntityGroup, Operation } from '../../types.ts';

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

/** One definite part of the result being shared, as the page holds it. */
type SearchSharePart = {
    partIndex: number;
    variableText: string | null;
    specId: string;
    identity: unknown;
    // The Spec's named groups, keyed by role key, which the replay posts
    // beside the identity. Null when no role was asked for as a group.
    entityGroups?: Record<string, EntityGroup> | null;
    // What the question asked of the part beyond its data. The replay
    // carries them back.
    operations: Operation[];
    // The values the answer filled that the question did not ask for, as
    // the response gave them, [] included. The replay echoes them, so a
    // shared answer states the same defaults. Null when the response gave
    // none.
    assumptions?: Assumption[] | null;
    // The canonical definition from the resolve response, which register
    // and mint take. Not stored, since the identity is enough to replay.
    definition: unknown;
    // The part's own entry as the API gave it (`Part.entry`), which the
    // replay posts so the shared answer keeps its origin and its question's
    // exclusions. Null when the part has no identity entry.
    entry?: DatasetIdentityEntry | null;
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

/** A search share as the search page and its download read it, or null for
 *  a share of another kind or a payload that is not a search's. */
export const searchShareOf = (record: ShareRecord): SearchShare | null => {
    const payload = asRecord(record.payload);

    if (record.kind !== 'search' || !payload || !Array.isArray(payload['parts'])) {
        return null;
    }

    const refs = payload['parts'].map(refOf);

    if (refs.some((ref) => ref === null)) {
        return null;
    }

    return {
        id: record.id,
        mode: record.mode,
        query: textOrNull(payload['query']) ?? record.title ?? '',
        createdAt: record.createdAt,
        refs: (refs as SearchShareRef[]).toSorted((a, b) => a.partIndex - b.partIndex),
    };
};
