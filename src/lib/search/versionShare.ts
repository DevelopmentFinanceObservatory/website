import { apisCall } from '../apis/call.ts';
import { asRecord } from '../asRecord.ts';
import { SharesError, type CreateShareBody } from '../chat/apisShares.ts';
import { accountCaller, countedBucket, setApisCaller } from '../proxy/caller.ts';
import type { SearchAnswer } from './searchAnswer.ts';
import type { SearchShareMode } from './searchShareRequest.ts';
import { SEARCH_SHARE_MAX_PARTS } from './searchShareRequest.ts';
import type { VersionFacts } from './v2/types.ts';
import { requestVersionFacts } from './versionRequest.ts';

/**
 * Search shares of a v2 answer, made while V2_SEARCH_ENABLED is on. The
 * share is one create on the shares door (`POST /api/presentation/shares`)
 * naming `answer`: the query and, per part, its identity version 2 dataset,
 * its question and the `cv_` the page drew its chart from. dfo-apis reads
 * each dataset's definition and version, keeps a snapshot's versions, and
 * writes the payload: `version_parts`, which the v2 page and the share
 * download read, and `parts`, the v1 snapshot form of the same versions,
 * which the v1 page reads with V2_VERSIONS_ENABLED off and a release from
 * before v2 shares reads as its own (searchShareOf in searchSharePayload.ts).
 *
 * A snapshot part sent without a version refuses 409 `version_required`, and
 * a live part whose dataset has no version yet, as a fresh answer's has none,
 * refuses `frame_unavailable` with cause `unknown`.
 * The website then requests each such part's dataset version on route 8 and
 * sends the create once more with it.
 *
 * Every call goes as the end caller (endCallerOf), named as the `/v2`
 * gateway names a browser's call, so a signed-in share counts on its
 * account.
 *
 * No database or path-alias dependency, so `node --test` imports it.
 */

/** The `identity_version` a v2 answer's share request carries. */
export const VERSION_SHARE = 2;

export type VersionSharePart = {
    partIndex: number;
    dataset: string;
    question: string | null;
    /** The `cv_` the part's chart was drawn from, null when the page has none. */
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

/** Whether a share body is a v2 answer's. */
export const isVersionShareBody = (body: unknown): boolean =>
    asRecord(body)?.['identity_version'] === VERSION_SHARE;

/** The request a v2 answer's share body describes, or null for a 400. */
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
    /** Route 8, as the end caller: the latest version of `dataset`, and the
     *  dataset its facts name. */
    requestVersion: (dataset: string) => Promise<Pick<VersionFacts, 'id' | 'dataset'>>;
    /** The create on the shares door, as the end caller. */
    makeShare: (body: CreateShareBody) => Promise<{ id: string }>;
};

/** The answer's parts in part order, naming versions when requested. */
export const searchAnswer = (
    { query, parts }: VersionShareRequest,
    includeVersions: boolean,
): SearchAnswer => ({
    query,
    parts: parts
        .toSorted((a, b) => a.partIndex - b.partIndex)
        .map((part) => ({
            part_index: part.partIndex,
            dataset: part.dataset,
            question: part.question,
            ...(includeVersions && part.version ? { version: part.version } : {}),
        })),
});

export const versionShareBody = (request: VersionShareRequest): CreateShareBody => ({
    kind: 'search',
    latest: request.mode === 'live',
    title: request.query,
    cards: [],
    answer: searchAnswer(request, true),
});

/** Whether `error` refuses `request` for a version it did not send. */
const needsVersion = ({ mode, parts }: VersionShareRequest, error: unknown): boolean => {
    if (!(error instanceof SharesError) || parts.every((part) => part.version)) {
        return false;
    }

    return mode === 'snapshot'
        ? error.code === 'version_required'
        : error.code === 'frame_unavailable' && error.causeCode === 'unknown';
};

/** `parts` with each part that has no version given its dataset's latest
 *  version (route 8), read once per dataset. A part sends no version only when
 *  its chart never loaded, so the user saw no version and the latest is the
 *  one to keep. A mapped id takes the dataset the version's facts name. */
export const withVersions = async (
    parts: VersionSharePart[],
    requestVersion: VersionShareDeps['requestVersion'],
): Promise<VersionSharePart[]> => {
    const missing = [...new Set(parts.filter((part) => !part.version).map((part) => part.dataset))];
    const facts = await Promise.all(missing.map((dataset) => requestVersion(dataset)));
    const byDataset = new Map(missing.map((dataset, index) => [dataset, facts[index]!]));

    return parts.map((part) => {
        const read = part.version ? undefined : byDataset.get(part.dataset);

        return read ? { ...part, dataset: read.dataset.id, version: read.id } : part;
    });
};

/**
 * Stores a share of a v2 answer with one create on the shares door. A share
 * that dfo-apis refuses for a missing version (`needsVersion`) is sent once
 * more, each part without a version given its dataset's version from route 8. Every
 * other refusal rejects, and no share is stored.
 */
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

    const parts = await withVersions(request.parts, deps.requestVersion);

    return deps.makeShare(versionShareBody({ ...request, parts }));
};

/**
 * Names the end caller of `incoming` on headers bound for dfo-apis, as the
 * `/v2` gateway names a browser's call (forwardV2): a signed-in user by
 * their account, anyone else by their address folded as dfo-apis counts it.
 */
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

/** Route 8 and its job poll through `fetchImpl`, as the named end caller. */
export const versionShareCapture =
    ({
        base,
        fetchImpl,
        nameCaller,
        deadlineMs,
    }: {
        base: string;
        fetchImpl: Fetch;
        nameCaller: (headers: Headers) => void;
        deadlineMs: number;
    }): VersionShareDeps['requestVersion'] =>
    (dataset) =>
        requestVersionFacts(dataset, {
            base,
            deadlineMs,
            fetchImpl: (url, init) => {
                const headers = new Headers(init?.headers);

                nameCaller(headers);

                return apisCall(fetchImpl, url, { ...init, headers });
            },
        });

export const versionShareDeps = ({
    makeShare,
    ...capture
}: Parameters<typeof versionShareCapture>[0] & {
    makeShare: VersionShareDeps['makeShare'];
}): VersionShareDeps => ({ requestVersion: versionShareCapture(capture), makeShare });
