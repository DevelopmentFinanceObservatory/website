// No db or server-only imports, so a test can run it under plain node. The pages pass in the
// session and owner reads.

import { boundedLookup } from './boundedLookup.ts';
import { anonymousWho, type InternalEngUser } from './internalEng.ts';

type SessionUser = InternalEngUser & { id: string };

type Session = { user: SessionUser };

/**
 * `other` is a signed-in viewer who did not make the share, a guest's share included. `unknown` is
 * a read that failed or timed out, or an owner not known here, as a component's is not, so the
 * viewer may be the owner.
 */
export const SHARE_VIEWERS = ['owner', 'other', 'signed_out', 'unknown'] as const;

export type ShareViewer = (typeof SHARE_VIEWERS)[number];

/**
 * Only an `other` or `signed_out` view keeps `shareId`: share.create has the maker's user id and
 * the same share id, so an owner's view with the id would tie that account to the row, and an
 * `unknown` view may be the owner's.
 */
export const shareViewEvent = async ({
    shareId,
    props,
    label,
    readSession,
    ownsShare,
}: {
    shareId: string;
    props: Record<string, unknown>;
    label: string;
    readSession: () => Promise<Session | null>;
    ownsShare: (shareId: string, userId: string) => Promise<boolean | null>;
}): Promise<{ props: Record<string, unknown>; who: ReturnType<typeof anonymousWho> }> => {
    const session = await boundedLookup<Session | null | undefined>(
        readSession,
        undefined,
        `${label}: session read`,
    );
    const viewer = await viewerOf({ shareId, session, ownsShare, label });

    return {
        props:
            viewer === 'other' || viewer === 'signed_out'
                ? { ...props, shareId, viewer }
                : { ...props, viewer },
        who: anonymousWho(session?.user),
    };
};

const viewerOf = async ({
    shareId,
    session,
    ownsShare,
    label,
}: {
    shareId: string;
    session: Session | null | undefined;
    ownsShare: (shareId: string, userId: string) => Promise<boolean | null>;
    label: string;
}): Promise<ShareViewer> => {
    if (session === undefined) {
        return 'unknown';
    }

    if (session === null) {
        return 'signed_out';
    }

    const userId = session.user.id;
    // null marks a failed read, or an owner that is not known here.
    const owns = await boundedLookup<boolean | null>(
        () => ownsShare(shareId, userId),
        null,
        `${label}: owner read`,
    );

    if (owns === null) {
        return 'unknown';
    }

    return owns ? 'owner' : 'other';
};
