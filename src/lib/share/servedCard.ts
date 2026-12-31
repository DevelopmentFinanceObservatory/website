/**
 * The card a share's slot served for one card of the share's page
 * (`ServedCard`): the reference every surface that draws or downloads a
 * shared card reads. The share page (`/s/<id>`) and the embed
 * (`/embed/<id>`) take one from each slot read their server makes, and the
 * browser takes one from each answer of the refresh route. A card's
 * download names the card and frame of its reference, so the file holds the
 * values the card shows, whichever surface drew it and however late.
 *
 * dfo-apis decides what a slot holds and on which frame: a reference comes
 * from a slot read's reply, checked against the share record the read was
 * made for, never from a page's URL. A share page's `?pin=`, as an embed
 * takes it, is a request the slot may refuse (`PinPolicy`).
 *
 * Types and pure functions only, so the client and `node --test` import it.
 */

import type { CardRef, FrameRef } from '../chat/widgets.ts';

/** How current a slot's frame is, as dfo-apis states it on a slot read:
 *  `current`, the newest data it found or a snapshot's own frame;
 *  `pending`, newer data is building; `stale`, an older frame, because the
 *  newer one could not be checked or drawn, or a named frame the slot has
 *  served something after; `ended`, a slot nothing updates any more, with the
 *  time its figures were last checked, when dfo-apis knows it. */
export type SlotFreshness = 'current' | 'pending' | 'stale' | { ended: string | null };

/**
 * One card a share's page drew from a slot. `shareId` and `cardId` (the
 * page card's payload id) name it on the page, and `slot` (from 1) the slot
 * that drew it. `card` is the component and the exact revision the slot
 * served, and `frame` the frame it was drawn on. `mode` is the share's.
 * `shareRevision` is the share revision whose record the read was checked
 * against, null for a read made without one, such as the browser's.
 * `freshness` is dfo-apis' word on the frame when it was read, null when the
 * reply named none. Plain JSON.
 */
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

/** What a live card whose `?pin=` the slot no longer serves shows. `hold`:
 *  the card says its data has moved on and asks for a reload, as a Library
 *  artifact's embed does, whose page shows the pinned frame's table and
 *  download beside it. `follow`: the slot's current card, as a standalone
 *  embed draws it. */
export type PinPolicy = 'hold' | 'follow';

/** Whether two card references name one component at one revision. */
export const sameCard = (a: CardRef, b: CardRef): boolean =>
    a.component_id === b.component_id && a.revision === b.revision;

/** The freshness a value read as JSON holds, or null for any other value. */
export const freshnessOf = (value: unknown): SlotFreshness | null => {
    if (value === 'current' || value === 'pending' || value === 'stale') {
        return value;
    }

    if (typeof value !== 'object' || value === null || !('ended' in value)) {
        return null;
    }

    return { ended: typeof value.ended === 'string' ? value.ended : null };
};

/** Whether a freshness is of a slot nothing updates any more. */
export const isEnded = (freshness: SlotFreshness | null): freshness is { ended: string | null } =>
    typeof freshness === 'object' && freshness !== null;

/** Whether nothing updates any card of `loads` any more: at least one was drawn, every slot read
 *  has ended, one with nothing to draw too, and none is left unread. */
export const allEnded = (
    loads: readonly { state: string; reason?: string; freshness?: SlotFreshness | null }[],
): boolean => {
    const drawn = ({ state }: { state: string }) => state === 'drawn' || state === 'valued';

    return (
        loads.some(drawn) &&
        loads.every(
            (load) =>
                load.state !== 'unavailable' &&
                ((!drawn(load) && load.reason !== 'no_data') || isEnded(load.freshness ?? null)),
        )
    );
};

/**
 * The reference of a card drawn at `at` from a read that served `card` on
 * `frame`, or null for a read that names no frame, which no download can
 * pin.
 */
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

/** The card and frame a reference names, as a slot route's pin takes them. */
export const servedPin = ({ card, frame }: ServedCard): { card: CardRef; frame: FrameRef } => ({
    card,
    frame,
});
