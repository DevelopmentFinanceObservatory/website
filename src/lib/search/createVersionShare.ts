import { createOwnedShare } from '@/lib/chat/apisShares';
import { componentShareToken, sharesBackendFor } from '@/lib/chat/shareStore';
import {
    asSharesError,
    componentShareAction,
    componentShareWritesEnabled,
    storeComponentPage,
} from '@/lib/components/sharePages';
import { db } from '@/lib/db';
import { searchApiBase } from '@/lib/searchApi';
import { datasetsFetch } from './datasetsFetch.ts';
import {
    createVersionShare,
    endCallerOf,
    searchAnswer,
    versionShareCapture,
    withVersions,
    versionShareDeps,
    type VersionShareRequest,
} from './versionShare.ts';

const CAPTURE_POLL_DEADLINE_MS = 50_000;

/** Makes an answer page as the end caller. The write switch selects the legacy shares API
 *  for rollback. Native snapshots capture missing versions before their one create. */
export const createSearchVersionShare = async (
    incoming: Headers,
    userId: string | null,
    request: VersionShareRequest,
): Promise<{ id: string }> => {
    const nameCaller = endCallerOf(incoming, userId);
    const backend = { ...sharesBackendFor(incoming), nameCaller };
    const capture = {
        base: searchApiBase(),
        fetchImpl: datasetsFetch,
        nameCaller,
        deadlineMs: CAPTURE_POLL_DEADLINE_MS,
    };

    if (!componentShareWritesEnabled()) {
        return createVersionShare(
            request,
            versionShareDeps({
                ...capture,
                makeShare: (body) => createOwnedShare({ db, backend }, userId, body),
            }),
        );
    }

    const token = await componentShareToken(incoming, userId);
    const snapshot = request.mode === 'snapshot';
    const parts = snapshot
        ? await withVersions(request.parts, versionShareCapture(capture))
        : request.parts;

    try {
        return await storeComponentPage(
            backend,
            { answer: searchAnswer({ ...request, parts }, snapshot) },
            token,
            componentShareAction(incoming),
        );
    } catch (error) {
        return asSharesError(error);
    }
};
