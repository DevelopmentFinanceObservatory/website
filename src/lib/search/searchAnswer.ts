import { asRecord } from '../asRecord.ts';
import { SEARCH_SHARE_MAX_PARTS } from './searchShareRequest.ts';

export type SearchAnswer = {
    query: string;
    parts: {
        part_index: number;
        dataset: string;
        question: string | null;
        version?: string;
    }[];
};

type LiveAnswer = { mode: 'live'; query: string; parts: SearchAnswer['parts'] };
type SnapshotPart = SearchAnswer['parts'][number] & { version: string; artifact_digest: string };
type SnapshotAnswer = { mode: 'snapshot'; query: string; parts: SnapshotPart[] };

export type StoredSearchAnswer = LiveAnswer | SnapshotAnswer;

const datasetId = /^spec_[0-9a-f]{32}$/;
const versionId = /^cv_[0-9a-f]{32}$/;
const csvDigest = /^sha256:[0-9a-f]{64}$/;

/** The answer of a page with every part live, or every part fixed to a captured CSV. */
export const readSearchAnswer = (value: unknown): StoredSearchAnswer | null => {
    const body = asRecord(value);

    if (
        typeof body?.query !== 'string' ||
        !body.query.trim() ||
        !Array.isArray(body.parts) ||
        body.parts.length === 0 ||
        body.parts.length > SEARCH_SHARE_MAX_PARTS
    ) {
        return null;
    }

    const live: LiveAnswer['parts'] = [];
    const snapshots: SnapshotPart[] = [];
    const indices = new Set<number>();

    for (const raw of body.parts) {
        const part = asRecord(raw);

        if (
            !part ||
            typeof part.part_index !== 'number' ||
            !Number.isSafeInteger(part.part_index) ||
            part.part_index < 0 ||
            indices.has(part.part_index) ||
            typeof part.dataset !== 'string' ||
            !datasetId.test(part.dataset) ||
            (typeof part.question !== 'string' && part.question !== null)
        ) {
            return null;
        }

        indices.add(part.part_index);

        const common = {
            part_index: part.part_index,
            dataset: part.dataset,
            question: part.question,
        };

        if (part.version === undefined && part.artifact_digest === undefined) {
            live.push(common);
        } else if (
            typeof part.version === 'string' &&
            versionId.test(part.version) &&
            typeof part.artifact_digest === 'string' &&
            csvDigest.test(part.artifact_digest)
        ) {
            snapshots.push({
                ...common,
                version: part.version,
                artifact_digest: part.artifact_digest,
            });
        } else {
            return null;
        }
    }

    if (live.length === body.parts.length) return { mode: 'live', query: body.query, parts: live };
    if (snapshots.length === body.parts.length) {
        return { mode: 'snapshot', query: body.query, parts: snapshots };
    }

    return null;
};
