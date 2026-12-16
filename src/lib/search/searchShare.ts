import { getShare, makeShare } from '@/lib/chat/shareStore';
import type { Assumption, DatasetIdentityEntry, EntityGroup, Operation } from '@/lib/search/types';
import { searchApiBase } from '@/lib/searchApi';
import { apisFetch } from '../apisAuth.ts';
import { registerDefinitions } from './registerDefinitions.ts';
import { normalizeResponse } from './searchClient.ts';
import { searchShareOf, searchSharePayload, type Captured } from './searchSharePayload.ts';
import {
    resolutionShareParts,
    type SearchShareMode,
    type SearchSharePart,
} from './searchShareRequest.ts';
import { datasetsFetch } from './datasetsFetch.ts';
import { captureShareSnapshot, captureVersion } from './snapshot.ts';
import { requestVersionFacts } from './versionRequest.ts';
import { createVersionShare, type VersionShareRequest } from './versionShare.ts';
import { versionsEnabled } from './versionsSetting.ts';

/**
 * Search shares (server only), held in dfo-apis as `kind: search` with the
 * website's payload (searchSharePayload.ts). A link to a search result
 * stores no numbers: each part holds the dataset it resolved to, and the
 * data comes back from the Datasets API when the link opens.
 *
 *   live     — each part's definition is registered, one
 *              `POST /api/datasets/register` call per definition, and the
 *              link replays them through `dataset_resubmit`, so it
 *              always shows today's data.
 *   snapshot — each part is minted with the default options, a CSV bundle
 *              (`POST /api/datasets`), and that artifact pinned
 *              (`POST /api/datasets/{id}/{cv}/pin`) and stored by its digest,
 *              so the link serves the exact bytes captured here. A pin that
 *              fails fails the share: an unpinned snapshot would expire with
 *              the working tier. See `captureSnapshot` in snapshot.ts. With
 *              V2_VERSIONS_ENABLED on, the part's `/v2` version is requested
 *              and kept through the same pin route instead, and the part
 *              stores its `cv_` as `version` beside the same values
 *              (`captureVersion`).
 */

export type SearchShareRef = {
    partIndex: number;
    variableText: string | null;
    specId: string;
    identity: unknown;
    entityGroups: Record<string, EntityGroup> | null;
    operations: Operation[];
    // Null for a share stored without assumptions.
    assumptions: Assumption[] | null;
    // The part's own entry, which the replay posts. Null for a share
    // stored before shares kept it.
    entry?: DatasetIdentityEntry | null;
    contentVersion: string | null;
    // The file a snapshot captured and pinned. Null for a live share, and
    // for a snapshot stored before digests were kept.
    artifactDigest: string | null;
    // The `/v2` version a snapshot captured, equal to contentVersion. Absent
    // for a share captured on the v1 path.
    version?: string;
};

export type SearchShare = {
    id: string;
    mode: SearchShareMode;
    query: string;
    createdAt: string;
    refs: SearchShareRef[];
    // 2 for a v2 answer's share (versionShare.ts), whose refs name identity
    // version 2 datasets; absent for a share the v1 page made.
    identityVersion?: 2;
    // A v2 answer's share only: the v1 answer to its question, which the
    // v1 page replays when V2_VERSIONS_ENABLED is off.
    v1Refs?: SearchShareRef[];
};

// A capture runs inside a server request, so its poll gets a short
// deadline; a capture still running past it throws like any other capture
// failure, and POST /api/share answers 502 `platform_refused` without
// storing a link that cannot open.
const CAPTURE_POLL_DEADLINE_MS = 50_000;
// How long a v2 share waits on a dataset's stored definition (route 6).
const DEFINITION_READ_TIMEOUT_MS = 10_000;
// How long a v2 share waits on the v1 answer to its question.
const V1_RESOLVE_TIMEOUT_MS = 60_000;

/** The v1 answer to `query` (Search's resolve, buffered, without
 *  observations): its definite parts as the v1 page shares them, each
 *  definition registered, as a live share of the v1 page registers its. */
const resolveV1 = async (query: string): Promise<SearchSharePart[]> => {
    const res = await apisFetch(`${searchApiBase()}/api/search/resolve`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({
            schema_version: 1,
            input: { kind: 'raw_text', query },
            response_options: { include_option_coverage: false, include_observations: false },
        }),
        cache: 'no-store',
        signal: AbortSignal.timeout(V1_RESOLVE_TIMEOUT_MS),
    });

    if (!res.ok) {
        throw new Error(`the v1 resolve answered ${res.status}`);
    }

    const parts = resolutionShareParts(normalizeResponse(await res.json()));
    const distinct = new Map(parts.map((part) => [part.specId, part.definition]));

    await registerDefinitions({ base: searchApiBase(), definitions: [...distinct.values()] });

    return parts;
};

const capture = (part: SearchSharePart) =>
    captureShareSnapshot({
        versions: versionsEnabled(),
        base: searchApiBase(),
        specId: part.specId,
        definition: part.definition,
        principal: process.env.DFO_PRINCIPAL,
        pollDeadlineMs: CAPTURE_POLL_DEADLINE_MS,
    });

export const createSearchShare = async (
    incoming: Headers,
    userId: string | null,
    mode: SearchShareMode,
    query: string,
    parts: SearchSharePart[],
): Promise<{ id: string }> => {
    const ordered = [...parts].sort((a, b) => a.partIndex - b.partIndex);
    // Two parts can fold onto one dataset: register / capture each once.
    const distinct = [...new Map(ordered.map((part) => [part.specId, part])).values()];
    const capturedBySpec = new Map<string, Captured>();

    if (mode === 'snapshot') {
        const results = await Promise.all(distinct.map(capture));

        distinct.forEach((part, index) => capturedBySpec.set(part.specId, results[index]!));
    } else {
        await registerDefinitions({
            base: searchApiBase(),
            definitions: distinct.map((part) => part.definition),
        });
    }

    return makeShare(incoming, userId, {
        kind: 'search',
        latest: mode === 'live',
        title: query,
        cards: [],
        payload: searchSharePayload(
            query,
            ordered.map((part) => ({ part, captured: capturedBySpec.get(part.specId) ?? null })),
        ),
    });
};

/**
 * Stores a share of a v2 answer (versionShare.ts): each dataset's version
 * read on route 8, kept for a snapshot, and the share naming the dataset id
 * and `cv_` of each part.
 */
export const createSearchVersionShare = (
    incoming: Headers,
    userId: string | null,
    request: VersionShareRequest,
): Promise<{ id: string }> =>
    createVersionShare(request, {
        requestVersion: (dataset) =>
            requestVersionFacts(dataset, {
                base: searchApiBase(),
                fetchImpl: datasetsFetch,
                deadlineMs: CAPTURE_POLL_DEADLINE_MS,
            }),
        keepVersion: (dataset) =>
            captureVersion({
                base: searchApiBase(),
                specId: dataset,
                principal: process.env.DFO_PRINCIPAL,
                pollDeadlineMs: CAPTURE_POLL_DEADLINE_MS,
            }),
        readDefinition: async (dataset) => {
            const res = await datasetsFetch(
                `${searchApiBase()}/v2/datasets/${encodeURIComponent(dataset)}`,
                { cache: 'no-store', signal: AbortSignal.timeout(DEFINITION_READ_TIMEOUT_MS) },
            );

            if (!res.ok) {
                throw new Error(`route 6 answered ${res.status} for ${dataset}`);
            }

            return ((await res.json()) as { definition?: unknown }).definition ?? null;
        },
        resolveV1,
        makeShare: (body) => makeShare(incoming, userId, body),
    });

/** A search share by id, or null for no share or a share of another kind. */
export const getSearchShare = async (id: string): Promise<SearchShare | null> => {
    const record = await getShare(id);

    return record && searchShareOf(record);
};
