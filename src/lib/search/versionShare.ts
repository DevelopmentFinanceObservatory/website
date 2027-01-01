import { namingCaller } from '../apis/call.ts';
import { asRecord } from '../asRecord.ts';
import { SharesError, type CreateShareBody } from '../chat/apisShares.ts';
import { accountCaller, countedBucket, setApisCaller } from '../proxy/caller.ts';
import type { SearchShareMode } from './searchShareRequest.ts';
import { SEARCH_SHARE_MAX_PARTS } from './searchShareRequest.ts';
import type { VersionFacts } from './v2/types.ts';
import { requestVersionFacts } from './versionRequest.ts';

/**
 * Search shares of a v2 answer, each one create on the shares door (`POST
 * /internal/presentation/shares`). dfo-apis writes the payload.
 * A part can have no version yet, and the door then refuses: a snapshot part with 409
 * `version_required`, a live part with `frame_unavailable` and cause `unknown`. The website
 * requests each such dataset's version on route 8 and sends the create once more.
 * Every call goes as the end caller (`endCallerOf`), so a signed-in share counts on its account.
 * No database or path-alias dependency, so `node --test` imports this module directly.
 */

export const VERSION_SHARE = 2;

export type VersionSharePart = {
    partIndex: number;
    dataset: string;
    question: string | null;
    version: string | null;
};

export type VersionShareRequest = {
    mode: SearchShareMode;
    query: string;
    parts: VersionSharePart[];
};

const DATASET_SHAPE = /^spec_[a-z0-9]+$/;
const VERSION_SHAPE = /^cv_[0-9a-f]{32}$/;
// The shares door counts Unicode code points in the answer and its parts.
const ANSWER_TEXT_MAX_LENGTH = 500;
const boundedAnswerText = (text: string): string =>
    Array.from(text).slice(0, ANSWER_TEXT_MAX_LENGTH).join('');

const readPart = (value: unknown): VersionSharePart | null => {
    const part = asRecord(value);
    const version = part?.['version'];

    if (
        !part ||
        typeof part['partIndex'] !== 'number' ||
        !Number.isSafeInteger(part['partIndex']) ||
        part['partIndex'] < 0 ||
        typeof part['dataset'] !== 'string' ||
        !DATASET_SHAPE.test(part['dataset']) ||
        (part['question'] != null && typeof part['question'] !== 'string') ||
        (version != null && (typeof version !== 'string' || !VERSION_SHAPE.test(version)))
    ) {
        return null;
    }

    return {
        partIndex: part['partIndex'],
        dataset: part['dataset'],
        question: typeof part['question'] === 'string' ? boundedAnswerText(part['question']) : null,
        version: typeof version === 'string' ? version : null,
    };
};

export const isVersionShareBody = (body: unknown): boolean =>
    asRecord(body)?.['identity_version'] === VERSION_SHARE;

export const readVersionShareRequest = (body: unknown): VersionShareRequest | null => {
    const record = asRecord(body);
    const mode = record?.['mode'];
    const query =
        typeof record?.['query'] === 'string' ? boundedAnswerText(record['query'].trim()) : '';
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

export type VersionShareDeps = {
    requestVersion: (dataset: string) => Promise<Pick<VersionFacts, 'id' | 'dataset'>>;
    makeShare: (body: CreateShareBody) => Promise<{ id: string }>;
};

export const versionShareBody = ({ mode, query, parts }: VersionShareRequest): CreateShareBody => ({
    kind: 'search',
    latest: mode === 'live',
    title: query,
    cards: [],
    answer: {
        query,
        parts: parts
            .toSorted((a, b) => a.partIndex - b.partIndex)
            .map((part) => ({
                part_index: part.partIndex,
                dataset: part.dataset,
                question: part.question,
                ...(part.version ? { version: part.version } : {}),
            })),
    },
});

const needsVersion = ({ mode, parts }: VersionShareRequest, error: unknown): boolean => {
    if (!(error instanceof SharesError) || parts.every((part) => part.version)) {
        return false;
    }

    return mode === 'snapshot'
        ? error.code === 'version_required'
        : error.code === 'frame_unavailable' && error.causeCode === 'unknown';
};

/** A part has no version only when its chart never loaded, so the user saw none and the latest is
 *  the one to keep. A mapped id takes the dataset the version's facts name. */
const withVersions = async (
    parts: VersionSharePart[],
    deps: VersionShareDeps,
): Promise<VersionSharePart[]> => {
    const missing = [...new Set(parts.filter((part) => !part.version).map((part) => part.dataset))];
    const facts = await Promise.all(missing.map((dataset) => deps.requestVersion(dataset)));
    const byDataset = new Map(missing.map((dataset, index) => [dataset, facts[index]!]));

    return parts.map((part) => {
        const read = part.version ? undefined : byDataset.get(part.dataset);

        return read ? { ...part, dataset: read.dataset.id, version: read.id } : part;
    });
};

/** A share refused for a missing version is sent once more, with versions from route 8. Every other
 *  refusal rejects, and no share is stored. */
export const createVersionShare = async (
    request: VersionShareRequest,
    deps: VersionShareDeps,
): Promise<{ id: string }> => {
    try {
        return await deps.makeShare(versionShareBody(request));
    } catch (error) {
        if (!needsVersion(request, error)) {
            throw error;
        }
    }

    const parts = await withVersions(request.parts, deps);

    return deps.makeShare(versionShareBody({ ...request, parts }));
};

/** Names the end caller of `incoming` on headers bound for dfo-apis, as the `/v2` gateway does: a
 *  signed-in user by their account, anyone else by their address folded as dfo-apis counts it. */
export const endCallerOf =
    (incoming: Headers, userId: string | null) =>
    (outgoing: Headers): void =>
        setApisCaller(
            outgoing,
            incoming,
            'website',
            userId ? accountCaller(userId) : undefined,
            countedBucket,
        );

type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

export const versionShareDeps = ({
    base,
    fetchImpl,
    nameCaller,
    deadlineMs,
    makeShare,
}: {
    base: string;
    fetchImpl: Fetch;
    nameCaller: (headers: Headers) => void;
    deadlineMs: number;
    makeShare: VersionShareDeps['makeShare'];
}): VersionShareDeps => ({
    requestVersion: (dataset) =>
        requestVersionFacts(dataset, {
            base,
            deadlineMs,
            fetchImpl: namingCaller(fetchImpl, nameCaller),
        }),
    makeShare,
});
