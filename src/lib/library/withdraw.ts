import { type SharesBackend, SharesError, takeDown } from '../chat/apisShares.ts';
import { ComponentError, mutatePage } from '../components/client.ts';
import { COMPONENT_ID } from '../components/paths.ts';
import type { ArtifactShare } from './store.ts';

export type TokenShare = { shareId: string; writeToken: string };

/**
 * Answers `done` once dfo-apis has no such share, one it had already lost included, and otherwise
 * the failure's code or text, so the caller can keep the token for another try or for an operator.
 */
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
        if (error instanceof SharesError) {
            return error.code === 'share_not_found' ? 'done' : error.code;
        }
        if (error instanceof ComponentError) {
            return error.code === 'not_found' ? 'done' : error.code;
        }

        return String(error);
    }
};

export type ShareSettling = {
    takeDown: (share: TokenShare) => Promise<string>;
    /** Must throw when the record does not commit. */
    keepForCleanup: (row: TokenShare & { userId: string; reason: string }) => Promise<void>;
};

export type WithdrawDeps = ShareSettling & {
    share: (id: string) => Promise<ArtifactShare | null>;
    /** Must drop the share token in the same statement. */
    withdraw: (id: string) => Promise<{ slug: string } | 'not_found'>;
    isWithdrawn: (id: string) => Promise<boolean>;
};

/** `unsettled`: nothing changed. `unwritten`: the share is settled and the row write failed. */
export type WithdrawOutcome = 'withdrawn' | 'unsettled' | 'unwritten';

/** True once the share is gone or its `share_cleanup` record committed. */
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
            error: String(error),
        });

        return false;
    }
};

/**
 * Settles the share before it withdraws the row, so a failed take-down leaves the artifact
 * published with its token, ready for another try. After `unwritten`, the next call meets the share
 * gone or its cleanup record kept, and withdraws the row. When another call withdrew the row
 * meanwhile, the outcome is `withdrawn` too.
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
        console.error('library_withdrawal_not_written', { artifact: id, error: String(error) });

        return { slug, outcome: 'unwritten' };
    }
};
