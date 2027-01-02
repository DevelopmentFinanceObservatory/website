import { randomUUID } from 'node:crypto';

import { revalidateTag } from 'next/cache';
import { headers } from 'next/headers';
import type { NextRequest } from 'next/server';
import { cache } from 'react';

import {
    createOwnedShare,
    keepForCleanup,
    ownerShareWrite,
    readShare,
    SharesError,
    takeDownUserShares,
    type CreateShareBody,
    type ShareRecord,
    type SharesBackend,
} from './apisShares';
import type { ShareMode } from './shareMode';
import type { ShareKind } from './sharePrune';
import { heldShares, ownsShare, shareTokensFenced } from './shareTokens';

import { apisFetch, apisFirstPartyFetch } from '@/lib/apisAuth';
import { deleteAccountComponents } from '@/lib/auth/componentAccounts';
import { db } from '@/lib/db';
import {
    ComponentError,
    isCodeOfPage,
    mutatePage,
    ownPages,
    resolveComponentAlias,
} from '@/lib/components/client';
import {
    COMPONENT_ID,
    componentPagesEnabled,
    shareCodeOf,
    shareUnder,
} from '@/lib/components/paths';
import { everyCardWithdrawn, readSharedComponent } from '@/lib/components/shareChart';
import {
    asSharesError,
    componentShareWritesEnabled,
    createComponentShare,
    type MadeShare,
    nativeCards,
} from '@/lib/components/sharePages';
import { countedBucket, setApisCaller } from '@/lib/proxy/caller';
import { failedOperation } from '@/lib/proxy/failedOperation';
import { problem } from '@/lib/proxy/problem';
import { shareCacheTag } from '@/lib/share/cardLoad';
import { searchApiBase } from '@/lib/searchApi';
import type { SlotDeps } from '@/lib/studio/slotCards';
import { visitorToken } from '@/lib/tokens/visitor';

/**
 * Public shares, held in dfo-apis (src/lib/chat/apisShares.ts) and bound
 * here to the server's pool, its dfo-apis origin, and the caller of the
 * request at hand. A share is a pruned copy of what its maker was looking
 * at under a short id that dfo-apis mints:
 *   conversation → chat + canvas, as saved
 *   canvas       → the canvas only (transcript and activity dropped, since
 *                  the link must not leak the chat the sharer didn't share)
 *   card         → one card, with just its layout/title/note/view
 *   search       → a search result's dataset references (lib/search/searchShare.ts)
 * The data cards of a canvas or card share are its slots, and the rest of
 * the copy is the website's payload (src/lib/chat/sharePayload.ts). A
 * signed-in maker's write token is kept in `share_token`.
 */

export type { ShareKind, ShareRecord };

/** dfo-apis' share routes, naming the caller of `incoming`. Every call is
 *  the site's own, made for a page or route it serves, so its surface is
 *  `website`. */
export const sharesBackendFor = (incoming: Headers): SharesBackend => ({
    base: searchApiBase(),
    fetch: apisFetch,
    firstPartyFetch: apisFirstPartyFetch,
    nameCaller: (outgoing) =>
        setApisCaller(outgoing, incoming, 'website', undefined, countedBucket),
});

/** A share by id, or null. One read per request, however many readers. */
export const getShare = cache(async (id: string): Promise<ShareRecord | null> =>
    readShare(sharesBackendFor(await headers()), id),
);

export const getShareForPage = (id: string): Promise<ShareRecord | null> =>
    getShare(id).catch((error: unknown) => {
        if (error instanceof SharesError && error.status === 410) return null;
        throw error;
    });

const readShared = async (id: string, deadlineMs?: number) => {
    if (!componentPagesEnabled() || !COMPONENT_ID.test(id)) return null;

    const signal = deadlineMs === undefined ? undefined : AbortSignal.timeout(deadlineMs);
    const backend = { ...sharesBackendFor(await headers()), signal };

    return readSharedComponent(backend, { ...backend, fetch: apisFirstPartyFetch }, id);
};

/** A published v2 component page or card, deduplicated within the request. */
export const getComponentShare = cache(async (id: string) => {
    const shared = await readShared(id);

    return shared === 'withdrawn' ? null : shared;
});

/** The id of the component page that has `code`, or null. A page's code is as long as a v1 share's id,
 *  so a reader asks this for an id that no share has. A failed read throws. */
export const pageIdOfCode = async (incoming: Headers, code: string): Promise<string | null> => {
    if (!componentPagesEnabled()) return null;

    const backend = sharesBackendFor(incoming);

    try {
        const page = await resolveComponentAlias(backend, code, { throwFailed: true });

        return page && (await isCodeOfPage(backend, code, page.id)) ? page.id : null;
    } catch (error) {
        if (error instanceof ComponentError && error.status === 410) return null;
        throw error;
    }
};

/** `answer`, or where it refuses share `id` and the id is a component page's code, a redirect to the
 *  file of that page. The proxy serves a code's files, and leaves the request to the file's route when
 *  its check fails. A code that cannot be checked here either answers a 503 that a retry can outlive. */
export const orFileOfCode = async (
    request: NextRequest,
    id: string,
    answer: Response,
): Promise<Response> => {
    if (![400, 404].includes(answer.status) || !shareCodeOf(id)) return answer;

    try {
        // The code of a page made from a v1 share is the share's id, whose own files stay the share's.
        if (
            !request.nextUrl.searchParams.has('page_revision') &&
            (await readShare(sharesBackendFor(request.headers), id))
        ) {
            return answer;
        }

        const page = await pageIdOfCode(request.headers, id);

        if (!page) return answer;

        const { pathname, search } = request.nextUrl;

        return new Response(null, {
            status: 307,
            headers: {
                Location: `${shareUnder(pathname, page)}${search}`,
                'Cache-Control': 'no-store',
            },
        });
    } catch (error) {
        failedOperation('share_code_read', error);

        return problem({
            status: 503,
            code: 'service_unavailable',
            detail: 'The share could not be read. Try again.',
            retryable: true,
            headers: { 'Cache-Control': 'no-store' },
        });
    }
};

/** The component a Library artifact shows: `withdrawn` when dfo-apis says so of it or of
 *  every data card it shows, and null when it cannot be read for any other reason, a failed read
 *  included, so the artifact's page stays. With `deadlineMs`, a longer read is such a failure. */
export const getLibraryComponent = async (id: string, deadlineMs?: number) => {
    try {
        const shared = await readShared(id, deadlineMs);

        return shared && shared !== 'withdrawn' && everyCardWithdrawn(shared)
            ? 'withdrawn'
            : shared;
    } catch (error) {
        console.error('library_component_unavailable', {
            component: id,
            code: error instanceof ComponentError ? error.code : String(error),
        });

        return null;
    }
};

/** Whether `userId` made the share, for the `viewer` prop of its view
 *  events. Null for a component, whose owner only dfo-apis knows. A failed
 *  read rejects, so shareViewEvent records `unknown` for both. */
export const viewerOwnsShare = async (
    shareId: string,
    userId: string | null | undefined,
): Promise<boolean | null> =>
    COMPONENT_ID.test(shareId) ? null : ownsShare(db, { shareId, userId });

/** Make a share for `userId` (null for a guest), keeping a signed-in
 *  maker's write token. The request's `Idempotency-Key` names the submit a
 *  component page is made for. Without one, the request is its own submit.
 *  Every other share is one create on the shares door. */
export const makeShare = async (
    incoming: Headers,
    userId: string | null,
    body: CreateShareBody,
): Promise<MadeShare> => {
    const backend = sharesBackendFor(incoming);

    if (!componentShareWritesEnabled() || !nativeCards(body.cards)) {
        return createOwnedShare({ db, backend }, userId, body);
    }

    if (userId && (await shareTokensFenced(db, userId))) {
        throw new SharesError('account_deleting', { status: 409 });
    }

    const token = visitorToken(incoming, userId);

    if (!token) throw new SharesError('unauthorized', { status: 401 });

    return createComponentShare(backend, body, token, {
        action: incoming.get('idempotency-key') ?? randomUUID(),
    });
};

/** Keep a share no take-down removed in `share_cleanup`, for an operator,
 *  with the alerted `share_cleanup_recorded` line. */
export const keepShareForCleanup = (row: {
    shareId: string;
    userId: string;
    writeToken: string;
    reason: string;
}): Promise<void> => keepForCleanup(db, row);

/** Switch the caller's live share to snapshot, or take it down. A write
 *  that is done, or that finds the share already gone, expires the share's
 *  cached entries (`shareCacheTag`) on this instance. A component page takes
 *  its owner's writes while component pages are served, whether or not new
 *  ones can be made (`componentShareWritesEnabled`). */
export const writeOwnShare = async (
    incoming: Headers,
    write: { shareId: string; userId: string; action: 'snapshot' | 'delete' },
): ReturnType<typeof ownerShareWrite> => {
    const backend = sharesBackendFor(incoming);
    const expire = (id: string) => revalidateTag(shareCacheTag(id), { expire: 0 });

    if (componentPagesEnabled() && COMPONENT_ID.test(write.shareId)) {
        const token = visitorToken(incoming, write.userId);

        if (!token) return 'not_found';

        try {
            const changed = await mutatePage(backend, write.shareId, token, write.action);

            expire(write.shareId);

            return changed ? 'done' : 'not_found';
        } catch (error) {
            if (error instanceof ComponentError && error.code === 'unsupported_kind') {
                return 'unsupported_kind';
            }

            // Each write reads the page's version first, so a second try can
            // outlive a change made during this one.
            if (error instanceof ComponentError && error.code === 'edit_conflict') {
                throw new SharesError(error.code, { status: error.status, retryable: true });
            }

            return asSharesError(error);
        }
    }

    return ownerShareWrite({ db, backend, expire }, write);
};

/** A link its owner can remove. A v1 share states no `mode`. */
export type OwnLink = { id: string; shareCode?: string; mode?: ShareMode };

/** Which of the shares `ids` are in force and `userId`'s to remove. */
export const ownLinks = async (
    incoming: Headers,
    { ids, userId }: { ids: string[]; userId: string },
): Promise<OwnLink[]> => {
    const { pages = [], shares = [] } = Object.groupBy(ids, (id) =>
        COMPONENT_ID.test(id) ? 'pages' : 'shares',
    );
    const token = componentPagesEnabled() ? visitorToken(incoming, userId) : undefined;
    const [held, own] = await Promise.all([
        shares.length ? heldShares(db, { userId, shareIds: shares }) : [],
        token ? ownPages(sharesBackendFor(incoming), pages, token).catch(asSharesError) : [],
    ]);

    return [
        ...held.map((id) => ({ id })),
        ...own.map(({ id, shareCode, live }): OwnLink => ({
            id,
            ...(shareCode && { shareCode }),
            mode: live ? 'live' : 'snapshot',
        })),
    ];
};

/** Withdraw `userId`'s components, then take down every share they keep a
 *  token for, before their account is deleted. Throws when either fails. */
export const takeDownSharesOf = (incoming: Headers, userId: string): Promise<void> =>
    takeDownUserShares(
        {
            db,
            backend: sharesBackendFor(incoming),
            deleteComponents: () => deleteAccountComponents(db, userId),
        },
        userId,
    );

/** What the share pages, the live card routes, and a live share's check
 *  draw with: dfo-apis' share routes and public component reads. */
export const slotDepsFor = (incoming: Headers): SlotDeps => ({
    shares: sharesBackendFor(incoming),
});
