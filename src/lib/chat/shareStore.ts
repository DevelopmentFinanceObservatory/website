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
import { COMPONENT_ID, shareCodeOf, shareUnder } from '@/lib/components/paths';
import { everyCardWithdrawn, readSharedComponent } from '@/lib/components/shareChart';
import {
    asSharesError,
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
 * A canvas share drops the transcript and activity, since the link must not leak the chat the
 * sharer didn't share.
 */

export type { ShareKind, ShareRecord };

/** Every call is made for a page or route of the site, so its surface is `website`. */
export const sharesBackendFor = (incoming: Headers): SharesBackend => ({
    base: searchApiBase(),
    fetch: apisFetch,
    firstPartyFetch: apisFirstPartyFetch,
    nameCaller: (outgoing) =>
        setApisCaller(outgoing, incoming, 'website', undefined, countedBucket),
});

export const getShare = cache(async (id: string): Promise<ShareRecord | null> =>
    readShare(sharesBackendFor(await headers()), id),
);

export const getShareForPage = (id: string): Promise<ShareRecord | null> =>
    getShare(id).catch((error: unknown) => {
        if (error instanceof SharesError && error.status === 410) return null;
        throw error;
    });

const readShared = async (id: string, deadlineMs?: number) => {
    if (!COMPONENT_ID.test(id)) return null;

    const signal = deadlineMs === undefined ? undefined : AbortSignal.timeout(deadlineMs);
    const backend = { ...sharesBackendFor(await headers()), signal };

    return readSharedComponent(backend, { ...backend, fetch: apisFirstPartyFetch }, id);
};

export const getComponentShare = cache(async (id: string) => {
    const shared = await readShared(id);

    return shared === 'withdrawn' ? null : shared;
});

/** A page's code is as long as a v1 share's id, so a reader asks this for an id that no share
 *  has. A failed read throws. */
export const pageIdOfCode = async (incoming: Headers, code: string): Promise<string | null> => {
    const backend = sharesBackendFor(incoming);

    try {
        const page = await resolveComponentAlias(backend, code, { throwFailed: true });

        return page && (await isCodeOfPage(backend, code, page.id)) ? page.id : null;
    } catch (error) {
        if (error instanceof ComponentError && error.status === 410) return null;
        throw error;
    }
};

/** `answer`, or a redirect to the page's file where `answer` refuses an id that is a component
 *  page's code. A code that cannot be checked answers a retryable 503. */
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

/** Null when it cannot be read for any reason but a withdrawal, so the artifact's page stays. */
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

/** Null for a component, whose owner only dfo-apis knows. A failed read rejects, and the event
 *  records `unknown` for both. */
export const viewerOwnsShare = async (
    shareId: string,
    userId: string | null | undefined,
): Promise<boolean | null> =>
    COMPONENT_ID.test(shareId) ? null : ownsShare(db, { shareId, userId });

export const makeShare = async (
    incoming: Headers,
    userId: string | null,
    body: CreateShareBody,
): Promise<MadeShare> => {
    const backend = sharesBackendFor(incoming);

    if (!nativeCards(body.cards)) {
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

export const keepShareForCleanup = (row: {
    shareId: string;
    userId: string;
    writeToken: string;
    reason: string;
}): Promise<void> => keepForCleanup(db, row);

/** Expires the share's cached entries on this instance only. */
export const writeOwnShare = async (
    incoming: Headers,
    write: { shareId: string; userId: string; action: 'snapshot' | 'delete' },
): ReturnType<typeof ownerShareWrite> => {
    const backend = sharesBackendFor(incoming);
    const expire = (id: string) => revalidateTag(shareCacheTag(id), { expire: 0 });

    if (COMPONENT_ID.test(write.shareId)) {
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

            if (error instanceof ComponentError && error.code === 'edit_conflict') {
                throw new SharesError(error.code, { status: error.status, retryable: true });
            }

            return asSharesError(error);
        }
    }

    return ownerShareWrite({ db, backend, expire }, write);
};

export type OwnLink = { id: string; shareCode?: string; mode?: ShareMode };

export const ownLinks = async (
    incoming: Headers,
    { ids, userId }: { ids: string[]; userId: string },
): Promise<OwnLink[]> => {
    const { pages = [], shares = [] } = Object.groupBy(ids, (id) =>
        COMPONENT_ID.test(id) ? 'pages' : 'shares',
    );
    const token = visitorToken(incoming, userId);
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

export const takeDownSharesOf = (incoming: Headers, userId: string): Promise<void> =>
    takeDownUserShares(
        {
            db,
            backend: sharesBackendFor(incoming),
            deleteComponents: () => deleteAccountComponents(db, userId),
        },
        userId,
    );

export const slotDepsFor = (incoming: Headers): SlotDeps => ({
    shares: sharesBackendFor(incoming),
});
