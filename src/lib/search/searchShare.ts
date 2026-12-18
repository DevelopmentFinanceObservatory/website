import { createOwnedShare } from '@/lib/chat/apisShares';
import { getShare, makeShare, sharesBackendFor } from '@/lib/chat/shareStore';
import { db } from '@/lib/db';
import type { Assumption, DatasetIdentityEntry, EntityGroup, Operation } from '@/lib/search/types';
import { searchApiBase } from '@/lib/searchApi';
import { registerDefinitions } from './registerDefinitions.ts';
import { searchShareOf, searchSharePayload, type Captured } from './searchSharePayload.ts';
import { type SearchShareMode, type SearchSharePart } from './searchShareRequest.ts';
import { datasetsFetch } from './datasetsFetch.ts';
import { captureShareSnapshot } from './snapshot.ts';
import {
    createVersionShare,
    endCallerOf,
    versionShareDeps,
    type VersionShareRequest,
} from './versionShare.ts';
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
    // A v2 answer's share only: the v1 snapshot form of the same versions
    // (dfo-apis writes both), which the v1 page reads when
    // V2_VERSIONS_ENABLED is off.
    v1Refs?: SearchShareRef[];
};

// A capture runs inside a server request, so its poll gets a short
// deadline; a capture still running past it throws like any other capture
// failure, and POST /api/share answers 502 `platform_refused` without
// storing a link that cannot open.
const CAPTURE_POLL_DEADLINE_MS = 50_000;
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
 * Stores a share of a v2 answer (versionShare.ts): one create on the shares
 * door naming the answer, and on a `version_required` refusal, route 8 for
 * each part without a version and the create once more. Both go as the end
 * caller of `incoming` (endCallerOf).
 */
export const createSearchVersionShare = (
    incoming: Headers,
    userId: string | null,
    request: VersionShareRequest,
): Promise<{ id: string }> => {
    const nameCaller = endCallerOf(incoming, userId);
    const backend = { ...sharesBackendFor(incoming), nameCaller };

    return createVersionShare(
        request,
        versionShareDeps({
            base: searchApiBase(),
            fetchImpl: datasetsFetch,
            nameCaller,
            deadlineMs: CAPTURE_POLL_DEADLINE_MS,
            makeShare: (body) => createOwnedShare({ db, backend }, userId, body),
        }),
    );
};

/** A search share by id, or null for no share or a share of another kind. */
export const getSearchShare = async (id: string): Promise<SearchShare | null> => {
    const record = await getShare(id);

    return record && searchShareOf(record);
};
