import { type SharesBackend, SharesError, takeDown } from '../chat/apisShares.ts';
import { ComponentError, mutatePage } from '../components/client.ts';
import { COMPONENT_ID } from '../components/paths.ts';
import { failureLine, messageOrFailure } from '../failure.ts';
import type { ArtifactShare } from './store.ts';

/**
 * Withdrawing an artifact once its share is settled, with the database reads
 * and writes and the dfo-apis take-down passed in (./admin.ts passes the real ones), so
 * a test can stand in for either.
 */

/** A share the Library made, with its owner token. */
export type TokenShare = { shareId: string; writeToken: string };

/** Takes down a share with its write token, through the backend
 *  `backendOf` builds. Answers `done` once dfo-apis holds no such share, one
 *  it had already lost included, and otherwise the code of the failure
 *  (`SharesError`) or the error's text, a failure to build the backend
 *  included, so the caller can keep the token for another try or for an
 *  operator. */
export const takeDownShare = async (
    backendOf: () => SharesBackend,
    { shareId, writeToken }: TokenShare,
    mintComponentToken?: (owner: string) => string,
): Promise<string> => {
    try {
        const backend = backendOf();

        if (COMPONENT_ID.test(shareId)) {
            const owner = /^component-owner:([A-Za-z0-9_-]+)$/.exec(writeToken)?.[1];

            if (!owner || !mintComponentToken) return 'backend_invalid';

            await mutatePage(backend, shareId, mintComponentToken(owner), 'delete');
        } else {
            await takeDown(backend, shareId, writeToken);
        }

        return 'done';
    } catch (error) {
        if (error instanceof SharesError || error instanceof ComponentError) {
            return error.code === 'not_found' ? 'done' : error.code;
        }

        return messageOrFailure(error);
    }
};

export type ShareSettling = {
    /** Answers `done` once dfo-apis holds no such share, else the failure's
     *  code (`takeDownShare`). */
    takeDown: (share: TokenShare) => Promise<string>;
    /** Records the share in `share_cleanup` for an operator, and throws when
     *  the record does not commit (`keepShareForCleanup`). */
    keepForCleanup: (row: TokenShare & { userId: string; reason: string }) => Promise<void>;
};

export type WithdrawDeps = ShareSettling & {
    /** The artifact's slug and share, while its row holds the share token
     *  (`artifactShare`), else null. */
    share: (id: string) => Promise<ArtifactShare | null>;
    /** Withdraws and erases the row and drops its share token in one
     *  statement (`withdrawArtifact`). */
    withdraw: (id: string) => Promise<{ slug: string } | 'not_found'>;
    /** Whether the artifact's row is withdrawn (`isArtifactWithdrawn`). */
    isWithdrawn: (id: string) => Promise<boolean>;
};

/**
 * How a withdrawal ended: `withdrawn` once the share is settled and the row
 * withdrawn, `unsettled` when the share is neither taken down nor recorded
 * and nothing changed, and `unwritten` when the share is settled and the row
 * write failed.
 */
export type WithdrawOutcome = 'withdrawn' | 'unsettled' | 'unwritten';

/**
 * Takes down a share, or else records it in `share_cleanup` under `adminId`.
 * True once one of the two holds: dfo-apis confirmed the share is gone, or the
 * cleanup record committed. False when both failed, which logs
 * `share_cleanup_not_recorded` with the share id.
 */
export const settleShare = async (
    { takeDown, keepForCleanup }: ShareSettling,
    share: TokenShare,
    adminId: string,
): Promise<boolean> => {
    const removed = await takeDown(share);

    if (removed === 'done') {
        return true;
    }

    try {
        await keepForCleanup({ ...share, userId: adminId, reason: removed });

        return true;
    } catch (error) {
        console.error('share_cleanup_not_recorded', {
            share: share.shareId,
            reason: removed,
            error: failureLine(error),
        });

        return false;
    }
};

/**
 * Settles artifact `id`'s share first (`settleShare`), then withdraws the
 * row. When the share is not settled, nothing changes: the artifact stays
 * published with its token, and the Edit dialog's Delete runs it all again.
 * When the share is settled and the row write fails, the outcome is
 * `unwritten`, and the next call meets the share gone (dfo-apis' `not_found`
 * counts as done) or its cleanup record already kept, and withdraws the row.
 * When another call withdrew the row between this one's read and its write,
 * the outcome is `withdrawn` too. Answers `not_found` for an id no artifact
 * has and for a withdrawn one.
 */
export const withdraw = async (
    deps: WithdrawDeps,
    id: string,
    adminId: string,
): Promise<{ slug: string; outcome: WithdrawOutcome } | 'not_found'> => {
    const share = await deps.share(id);

    if (!share) {
        return 'not_found';
    }

    const { slug } = share;
    const settled = await settleShare(
        deps,
        { shareId: share.shareId, writeToken: share.shareWriteToken },
        adminId,
    );

    if (!settled) {
        return { slug, outcome: 'unsettled' };
    }

    try {
        if ((await deps.withdraw(id)) !== 'not_found' || (await deps.isWithdrawn(id))) {
            return { slug, outcome: 'withdrawn' };
        }

        return 'not_found';
    } catch (error) {
        console.error('library_withdrawal_not_written', {
            artifact: id,
            error: failureLine(error),
        });

        return { slug, outcome: 'unwritten' };
    }
};
