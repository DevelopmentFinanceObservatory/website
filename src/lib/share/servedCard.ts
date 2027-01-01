/**
 * The card and frame a share's slot served. A card's download names the reference it was drawn
 * from, so the file has the values the card shows, whichever surface drew it and however late.
 * A reference comes from a slot read's reply, never from a page's URL. A share page's `?pin=` is a
 * request the slot may refuse.
 * Types and pure functions only, so the client and `node --test` import it.
 */

import type { CardRef, FrameRef } from '../chat/widgets.ts';

/** `pending`: newer data is building. `stale`: an older frame, because the newer one could not be
 *  checked or drawn, or a named frame the slot has served something after. `ended`: nothing updates
 *  the slot any more, with the time its figures were last checked, when known. */
export type SlotFreshness = 'current' | 'pending' | 'stale' | { ended: string | null };

/** `cardId` is the page card's payload id, and `slot` counts from 1. `shareRevision` is the
 *  revision whose record the read was checked against, null for a read made without one, such as
 *  the browser's. Plain JSON. */
export type ServedCard = {
    shareId: string;
    cardId: string;
    slot: number;
    card: CardRef;
    frame: FrameRef;
    mode: 'live' | 'snapshot';
    shareRevision: number | null;
    freshness: SlotFreshness | null;
};

/** What a live card shows when its slot no longer serves the `?pin=`. `hold` says the data has
 *  moved on and asks for a reload, for a Library embed, whose page shows the pinned frame's table
 *  and download beside it. `follow` draws the slot's current card. */
export type PinPolicy = 'hold' | 'follow';

export const sameCard = (a: CardRef, b: CardRef): boolean =>
    a.component_id === b.component_id && a.revision === b.revision;

export const freshnessOf = (value: unknown): SlotFreshness | null => {
    if (value === 'current' || value === 'pending' || value === 'stale') {
        return value;
    }

    if (typeof value !== 'object' || value === null || !('ended' in value)) {
        return null;
    }

    return { ended: typeof value.ended === 'string' ? value.ended : null };
};

export const isEnded = (freshness: SlotFreshness | null): freshness is { ended: string | null } =>
    typeof freshness === 'object' && freshness !== null;

/** Null for a read that names no frame, which no download can pin. */
export const servedCardOf = (
    at: Pick<ServedCard, 'shareId' | 'cardId' | 'slot' | 'mode' | 'shareRevision'>,
    {
        card,
        frame,
        freshness,
    }: { card: CardRef; frame: FrameRef | null; freshness: SlotFreshness | null },
): ServedCard | null =>
    frame
        ? {
              ...at,
              card: { component_id: card.component_id, revision: card.revision },
              frame: { spec_id: frame.spec_id, content_version: frame.content_version },
              freshness,
          }
        : null;

export const servedPin = ({ card, frame }: ServedCard): { card: CardRef; frame: FrameRef } => ({
    card,
    frame,
});
