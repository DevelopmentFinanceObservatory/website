import { asRecord } from '../asRecord.ts';
import type { SearchShareMode } from './searchShareRequest.ts';
import { SEARCH_SHARE_MAX_PARTS } from './searchShareRequest.ts';
import type { CapturedSnapshot } from './snapshot.ts';

/**
 * Search shares of a v2 answer, made while V2_SEARCH_ENABLED is on. A part
 * names its dataset by its identity version 2 id. Each distinct dataset's
 * version is requested (route 8), and a snapshot keeps it (captureVersion in
 * snapshot.ts). Every stored part holds the dataset id the facts name and
 * the `cv_` read, under the column names every search share uses
 * (searchSharePayload.ts), so the share download (shareDownload.ts) and the
 * search page read it as they read a v1 capture's `version`. The page opens
 * a snapshot part at its `cv_` (route 10) and a live part at its dataset's
 * latest version (route 8).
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
        !Number.isInteger(part['partIndex']) ||
        typeof part['dataset'] !== 'string' ||
        !DATASET_SHAPE.test(part['dataset']) ||
        (part['question'] != null && typeof part['question'] !== 'string')
    ) {
        return null;
    }

    return {
        partIndex: part['partIndex'] as number,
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
        parts.some((part) => part === null)
    ) {
        return null;
    }

    return { mode, query, parts: parts as VersionSharePart[] };
};

/** The version a share read of a dataset: its id, and the dataset the
 *  facts name, which a mapped id resolves to. */
export type SharedVersion = { dataset: string; version: string; digest: string | null };

export type VersionShareDeps = {
    /** Route 8: the latest version of `dataset`. */
    requestVersion: (dataset: string) => Promise<{ id: string; dataset?: string }>;
    /** Route 8 and a keep of the version (captureVersion). */
    keepVersion: (dataset: string) => Promise<CapturedSnapshot>;
    makeShare: (body: {
        kind: 'search';
        latest: boolean;
        title: string;
        cards: [];
        payload: unknown;
    }) => Promise<{ id: string }>;
};

const sharedVersion = async (
    mode: SearchShareMode,
    dataset: string,
    deps: VersionShareDeps,
): Promise<SharedVersion> => {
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

/** A v2 answer's share payload: each part's dataset and version. */
export const versionSharePayload = (
    query: string,
    parts: { part: VersionSharePart; shared: SharedVersion }[],
) => ({
    query,
    parts: parts.map(({ part, shared }) => ({
        part_index: part.partIndex,
        spec_id: shared.dataset,
        identity: null,
        entity_groups: null,
        variable_text: part.question,
        content_version: shared.version,
        artifact_digest: shared.digest,
        operations: [],
        assumptions: null,
        entry: null,
        version: shared.version,
    })),
});

/**
 * Stores a share of a v2 answer: one version read (or keep) per distinct
 * dataset, then the share. A refused read or keep rejects, and no share is
 * stored.
 */
export const createVersionShare = async (
    { mode, query, parts }: VersionShareRequest,
    deps: VersionShareDeps,
): Promise<{ id: string }> => {
    const ordered = parts.toSorted((a, b) => a.partIndex - b.partIndex);
    const datasets = [...new Set(ordered.map((part) => part.dataset))];
    const read = await Promise.all(datasets.map((dataset) => sharedVersion(mode, dataset, deps)));
    const byDataset = new Map(datasets.map((dataset, index) => [dataset, read[index]!]));

    return deps.makeShare({
        kind: 'search',
        latest: mode === 'live',
        title: query,
        cards: [],
        payload: versionSharePayload(
            query,
            ordered.map((part) => ({ part, shared: byDataset.get(part.dataset)! })),
        ),
    });
};
