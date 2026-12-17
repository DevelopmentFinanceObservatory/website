import { asRecord } from '../asRecord.ts';
import { searchSharePayload } from './searchSharePayload.ts';
import type { SearchShareMode, SearchSharePart } from './searchShareRequest.ts';
import { SEARCH_SHARE_MAX_PARTS } from './searchShareRequest.ts';
import type { CapturedSnapshot } from './snapshot.ts';

/**
 * Search shares of a v2 answer, made while V2_SEARCH_ENABLED is on. A part
 * names its dataset by its identity version 2 id. Each distinct dataset's
 * version is requested (route 8), and a snapshot keeps it (captureVersion in
 * snapshot.ts). Every part in `version_parts` holds the dataset id the facts
 * name, that dataset's stored definition as its `identity` (route 6), and
 * the `cv_` read, under the column names every search share uses
 * (searchSharePayload.ts).
 *
 * Earlier readers only know `parts`. A snapshot stores the same captured
 * parts there so an older download link still selects the original file.
 * A live share stores the v1 answer there for replay on the v1 page.
 *
 * No database or path-alias dependency, so `node --test` imports it.
 */

/** The `identity_version` a v2 answer's share request carries. */
export const VERSION_SHARE = 2;

export type VersionSharePart = { partIndex: number; dataset: string; question: string | null };

export type VersionShareRequest = {
    mode: SearchShareMode;
    query: string;
    parts: VersionSharePart[];
};

const DATASET_SHAPE = /^spec_[a-z0-9]+$/;
const QUESTION_MAX_LENGTH = 500;

const readPart = (value: unknown): VersionSharePart | null => {
    const part = asRecord(value);

    if (
        !part ||
        typeof part['partIndex'] !== 'number' ||
        !Number.isSafeInteger(part['partIndex']) ||
        part['partIndex'] < 0 ||
        typeof part['dataset'] !== 'string' ||
        !DATASET_SHAPE.test(part['dataset']) ||
        (part['question'] != null && typeof part['question'] !== 'string')
    ) {
        return null;
    }

    return {
        partIndex: part['partIndex'],
        dataset: part['dataset'],
        question:
            typeof part['question'] === 'string'
                ? part['question'].slice(0, QUESTION_MAX_LENGTH)
                : null,
    };
};

/** Whether a share body is a v2 answer's. */
export const isVersionShareBody = (body: unknown): boolean =>
    asRecord(body)?.['identity_version'] === VERSION_SHARE;

/** The request a v2 answer's share body describes, or null for a 400. */
export const readVersionShareRequest = (body: unknown): VersionShareRequest | null => {
    const record = asRecord(body);
    const mode = record?.['mode'];
    const query = typeof record?.['query'] === 'string' ? record['query'].trim().slice(0, 500) : '';
    const raw = Array.isArray(record?.['parts']) ? (record['parts'] as unknown[]) : [];
    const parts = raw.map(readPart);

    if (
        (mode !== 'live' && mode !== 'snapshot') ||
        !query ||
        parts.length === 0 ||
        parts.length > SEARCH_SHARE_MAX_PARTS ||
        parts.some((part) => part === null) ||
        new Set(parts.map((part) => part?.partIndex)).size !== parts.length
    ) {
        return null;
    }

    return { mode, query, parts: parts as VersionSharePart[] };
};

/** The version a share read of a dataset: its id, and the dataset the
 *  facts name, which a mapped id resolves to. */
export type SharedVersion = {
    dataset: string;
    version: string;
    digest: string | null;
    identity: object;
};

export type VersionShareDeps = {
    /** Route 8: the latest version of `dataset`. */
    requestVersion: (dataset: string) => Promise<{ id: string; dataset?: string }>;
    /** Route 8 and a keep of the version (captureVersion). */
    keepVersion: (dataset: string) => Promise<CapturedSnapshot>;
    /** Route 6: the stored definition of `dataset`, its `definition`. */
    readDefinition: (dataset: string) => Promise<unknown>;
    /** The v1 answer to `query`: its definite parts as the v1 page shares
     *  them, each definition registered for the replay. */
    resolveV1: (query: string) => Promise<SearchSharePart[]>;
    makeShare: (body: {
        kind: 'search';
        latest: boolean;
        title: string;
        cards: [];
        payload: unknown;
    }) => Promise<{ id: string }>;
};

const readVersion = async (
    mode: SearchShareMode,
    dataset: string,
    deps: VersionShareDeps,
): Promise<Omit<SharedVersion, 'identity'>> => {
    if (mode === 'snapshot') {
        const kept = await deps.keepVersion(dataset);

        return {
            dataset: kept.specId,
            version: kept.version ?? kept.contentVersion,
            digest: kept.artifactDigest,
        };
    }

    const facts = await deps.requestVersion(dataset);

    return { dataset: facts.dataset ?? dataset, version: facts.id, digest: null };
};

/** The version a share reads of `dataset`, and the stored definition of the
 *  dataset it resolved to. A dataset with no definition rejects, so no share
 *  stores a part without an identity. */
const sharedVersion = async (
    mode: SearchShareMode,
    dataset: string,
    deps: VersionShareDeps,
): Promise<SharedVersion> => {
    const read = await readVersion(mode, dataset, deps);
    const identity = await deps.readDefinition(read.dataset);

    if (identity === null || typeof identity !== 'object' || Array.isArray(identity)) {
        throw new Error(`dataset ${read.dataset} has no stored definition`);
    }

    return { ...read, identity };
};

// A null v1 answer denotes a snapshot. An empty array is a live share
// whose question had no definite v1 answer.
export const versionSharePayload = (
    query: string,
    parts: { part: VersionSharePart; shared: SharedVersion }[],
    v1: SearchSharePart[] | null,
) => {
    const versionParts = parts.map(({ part, shared }) => ({
        part_index: part.partIndex,
        spec_id: shared.dataset,
        identity: shared.identity,
        entity_groups: null,
        variable_text: part.question,
        content_version: shared.version,
        artifact_digest: shared.digest,
        operations: [],
        assumptions: null,
        entry: null,
        version: shared.version,
    }));

    // The earlier page resubmits each identity with non-empty variable text.
    const earlierParts =
        v1 === null
            ? versionParts.map((part) => ({
                  ...part,
                  variable_text: part.variable_text?.trim() || query,
              }))
            : searchSharePayload(
                  query,
                  v1.map((part) => ({ part, captured: null })),
              ).parts;

    return {
        identity_version: VERSION_SHARE,
        query,
        parts: earlierParts,
        version_parts: versionParts,
    };
};

/** Read or keep each distinct dataset once. Only live shares ask the
 *  question again, because a new answer can lose edits and part indices. */
export const createVersionShare = async (
    { mode, query, parts }: VersionShareRequest,
    deps: VersionShareDeps,
): Promise<{ id: string }> => {
    const ordered = parts.toSorted((a, b) => a.partIndex - b.partIndex);
    const datasets = [...new Set(ordered.map((part) => part.dataset))];
    const [read, v1] = await Promise.all([
        Promise.all(datasets.map((dataset) => sharedVersion(mode, dataset, deps))),
        mode === 'snapshot'
            ? null
            : deps.resolveV1(query).catch((error: unknown) => {
                  console.error('A v2 share stores no v1 answer: the v1 resolve failed.', error);

                  return [];
              }),
    ]);
    const byDataset = new Map(datasets.map((dataset, index) => [dataset, read[index]!]));

    return deps.makeShare({
        kind: 'search',
        latest: mode === 'live',
        title: query,
        cards: [],
        payload: versionSharePayload(
            query,
            ordered.map((part) => ({ part, shared: byDataset.get(part.dataset)! })),
            v1,
        ),
    });
};
