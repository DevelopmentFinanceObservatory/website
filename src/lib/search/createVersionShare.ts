import { createOwnedShare } from '@/lib/chat/apisShares';
import { sharesBackendFor } from '@/lib/chat/shareStore';
import { db } from '@/lib/db';
import { searchApiBase } from '@/lib/searchApi';
import { datasetsFetch } from './datasetsFetch.ts';
import {
    createVersionShare,
    endCallerOf,
    versionShareDeps,
    type VersionShareRequest,
} from './versionShare.ts';

const CAPTURE_POLL_DEADLINE_MS = 50_000;

/**
 * A `version_required` refusal is answered by making each missing version, then one more create.
 * All go as the end caller of `incoming`.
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
