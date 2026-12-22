import { PageLimitsError } from '../components/sharePages.ts';
import { SharesError } from './apisShares.ts';
import type { StudioShareRequest } from './shareMode.ts';
import { studioShareBody, type StudioShareBody } from './sharePayload.ts';

/**
 * Make the Studio share `share` through `create`. dfo-apis pins each slot's
 * frame on create and refuses `frame_unavailable` with cause `expired` when
 * one has aged out of retention, so a slotted snapshot canvas or conversation
 * share refused so is made once more with every card stored, as
 * `share_frames_unavailable` logs. Every other refusal passes through: a
 * revoked or quarantined frame must not publish its saved values, and a
 * derived frame whose recipe is still being written may pin on a later ask. A
 * card share takes at least one card and a live share a slot for each, so
 * neither has a stored form. A snapshot of v2 components that make a page past
 * its limits (`PageLimitsError`) is stored too, a card as a canvas of one, as
 * `buildStudioShare` stores one it finds past them. `storeStudioShare`
 * refuses to store the values of a v2 component dfo-apis does not serve.
 */
export const makeStudioShare = async <T>(
    request: StudioShareRequest,
    share: StudioShareBody,
    create: (body: StudioShareBody) => Promise<T>,
): Promise<T> => {
    try {
        return await create(share);
    } catch (error) {
        if (error instanceof PageLimitsError && !share.latest) {
            const stored = studioShareBody({ ...request, maxSlots: 0 });

            if (!('unslotted' in stored)) {
                return create({ ...stored, kind: 'canvas' });
            }
        }

        const storable = !share.latest && share.kind !== 'card' && share.cards.length > 0;

        if (
            !storable ||
            !(error instanceof SharesError) ||
            error.code !== 'frame_unavailable' ||
            error.causeCode !== 'expired'
        ) {
            throw error;
        }

        console.warn('share_frames_unavailable', { kind: share.kind, cards: share.cards.length });

        const stored = studioShareBody({ ...request, maxSlots: 0 });

        if ('unslotted' in stored) {
            throw error;
        }

        return create(stored);
    }
};
