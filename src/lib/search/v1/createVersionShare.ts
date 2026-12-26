import { createOwnedShare } from '@/lib/chat/apisShares';
import { sharesBackendFor } from '@/lib/chat/shareStore';
import { db } from '@/lib/db';
import { searchApiBase } from '@/lib/searchApi';
import { datasetsFetch } from '../datasetsFetch.ts';
import {
    createVersionShare,
    endCallerOf,
    versionShareDeps,
    type VersionShareRequest,
} from '../versionShare.ts';

const CAPTURE_POLL_DEADLINE_MS = 50_000;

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
