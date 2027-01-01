// No db or server-only imports, so a test can run it under plain node.

import type { RecordSlot } from '../chat/apisShares.ts';
import { MAX_LIST_IDS, NO_ID, TOKEN_PATTERN } from './limits.ts';

export type DataViewVia = 'share';

export type DataViewProps = {
    // Parallel lists in slot order, cut to MAX_LIST_IDS. An id that fails TOKEN_PATTERN, or a frame
    // dfo-apis did not record, is NO_ID.
    specIds: string[];
    contentVersions: string[];
    via: DataViewVia;
    host?: string;
    caller: string | null;
};

const tokenOr = (value: string): string => (TOKEN_PATTERN.test(value) ? value : NO_ID);

/** Null when the embed shows no data card. `shownSlots` are 1-based. */
export const embedDataView = ({
    slots,
    shownSlots,
    host,
    caller,
}: {
    slots: readonly RecordSlot[];
    shownSlots: Iterable<number>;
    host: string | null;
    caller: string | null;
}): DataViewProps | null => {
    const shown = new Set(shownSlots);
    const parts = new Map<string, [string, string]>();

    for (const { slot, card } of slots.toSorted((a, b) => a.slot - b.slot)) {
        if (!shown.has(slot) || !card) {
            continue;
        }

        if (card.frame) {
            const part: [string, string] = [
                tokenOr(card.frame.spec_id),
                tokenOr(card.frame.content_version),
            ];

            parts.set(part.join(' '), part);
        } else {
            parts.set(`slot ${slot}`, [NO_ID, NO_ID]);
        }
    }

    if (parts.size === 0) {
        return null;
    }

    return {
        specIds: [...parts.values()].map(([specId]) => specId).slice(0, MAX_LIST_IDS),
        contentVersions: [...parts.values()].map(([, version]) => version).slice(0, MAX_LIST_IDS),
        via: 'share',
        ...(host !== null && TOKEN_PATTERN.test(host) && { host }),
        caller,
    };
};
