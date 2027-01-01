/**
 * The cache entries of what dfo-apis serves for a share, under the share's tag (`shareCacheTag`).
 * Server-only, without a `server-only` import so `node --test` can load it.
 */

import { revalidateTag, unstable_cache } from 'next/cache.js';

import { asRecord } from '../asRecord.ts';
import {
    readShareRecord,
    SHARE_ID,
    SharesError,
    type ShareRecord,
    type SharesBackend,
} from '../chat/apisShares.ts';
import { SHARE_MAX_CARDS } from '../chat/sharePayload.ts';
import type { FrameRef, Widget } from '../chat/widgets.ts';
import { VERSION_WITHDRAWN } from '../search/withdrawn.ts';
import {
    type SlotCheck,
    pinLoadFailure,
    pageCards,
    readRecordView,
    refusalFailure,
    shownDataCardIds,
    shownPageCards,
} from '../studio/slotCards.ts';
import {
    cachedCardLoad,
    holdsPin,
    isReadFailure,
    PERMANENT_STATUSES,
    readSlotTarget,
    shareCacheTag,
    type SlotTarget,
    slotTargetOf,
} from './cardLoad.ts';
import { type EmbedPlan, embedPlanOf } from './embedPlan.ts';
import { REVALIDATE_SECONDS, SHARE_CARDS_MAX_AGE_MS } from './readBudgets.ts';

// How long a read may run on to fill the cache after its caller has stopped waiting for it.
export const FILL_DEADLINE_MS = 10_000;

/** `position` counts from 1. `sharedOn` is the frame the card was shared on, which its slot can
 *  move on from. Plain JSON, so the cache can store it. */
export type ShareCard = {
    id: string;
    position: number;
    target: SlotTarget;
    held: Widget;
    title: string | null;
    sharedOn: FrameRef | null;
};

/** A card as the slot check reads it. `target` is null for an empty slot and a snapshot slot with
 *  no recorded frame. `held` is the card the page shows until the slot fills it. Plain JSON, so the
 *  cache can store it. */
export type SlotPageCard = { slot: number; target: SlotTarget | null; held: Widget };

type SlotRefusal = { card: string | null; status: number | undefined; code: string };

/**
 * What the Library and the share's card routes read of a share. Plain JSON, so the cache can store
 * it.
 * `cards`: the cards a card or canvas share shows from a slot, in the Library page's order, without
 * a snapshot card whose slot recorded no frame. `slotCards`: every card the page draws from a slot,
 * for any kind of share, that snapshot card included.
 * `dataIds`: every data card the page shows, in page order, which finds each card's citation in the
 * artifact's `cardCites`. `single`: whether one chart stands for the whole artifact, true for a
 * share of no cards.
 * `snapshotAt`: when a snapshot was made. `embed`: null for a share the Library does not publish.
 * `revision`: 0 for no share. `readAt`: milliseconds since the epoch.
 */
export type ShareCards = {
    cards: ShareCard[];
    embed: EmbedPlan | null;
    slotCards: SlotPageCard[];
    snapshot: boolean;
    dataIds: string[];
    refused: SlotRefusal | null;
    single: boolean;
    snapshotAt: string | null;
    revision: number;
    readAt: number;
};

const savedTitle = (payload: unknown, id: string): string | undefined => {
    const title = asRecord(asRecord(payload)?.['titles'])?.[id];

    return typeof title === 'string' && title.trim() ? title : undefined;
};

// Null for an error that `PERMANENT_STATUSES` does not cover or dfo-apis marked `retryable`. A
// reply outside dfo-apis' shape names no status, so it is a failed read the cache does not keep.
const permanentRefusal = (error: unknown): SlotRefusal | null =>
    isReadFailure(error) &&
    !error.retryable &&
    error.status !== undefined &&
    PERMANENT_STATUSES.has(error.status)
        ? { card: null, status: error.status, code: error.code }
        : null;

/** A refusal that a later read will not change, withdrawn data included, is kept in `refused`. Null
 *  for a share dfo-apis does not have. Any other failed read throws its `SharesError`. */
const readShareCards = async (
    shares: SharesBackend,
    shareId: string,
): Promise<ShareCards | null> => {
    let share: ShareRecord;

    try {
        share = await readShareRecord(shares, shareId);
    } catch (error) {
        if (
            error instanceof SharesError &&
            error.status === 404 &&
            error.code !== VERSION_WITHDRAWN
        ) {
            return null;
        }

        const refusal = permanentRefusal(error);

        if (refusal) {
            return { ...noCards(), refused: refusal };
        }

        throw error;
    }

    const record = share;
    const slotted = {
        slotCards: pageCards(record).flatMap(({ slot, held }) =>
            slot === null ? [] : [{ slot, target: slotTargetOf(record, slot), held }],
        ),
        snapshot: record.mode === 'snapshot',
        single: record.kind === 'card',
    };

    if (record.kind !== 'card' && record.kind !== 'canvas') {
        return { ...noCards(), ...slotted };
    }

    const { payload } = record;

    return {
        cards: shownPageCards(record).flatMap((page, index) => {
            const target = page.ref && page.slot !== null && slotTargetOf(record, page.slot);

            return target
                ? [
                      {
                          id: page.id,
                          position: index + 1,
                          target,
                          held: page.held,
                          title: savedTitle(payload, page.id) ?? null,
                          sharedOn:
                              record.slots.find(({ slot }) => slot === page.slot)?.card?.frame ??
                              null,
                      },
                  ]
                : [];
        }),
        ...slotted,
        embed: embedPlanOf(
            { ...record, kind: record.kind },
            await readRecordView({ shares }, record, { read: false }),
        ),
        dataIds: shownDataCardIds(record),
        refused: null,
        snapshotAt: record.mode === 'snapshot' ? record.createdAt : null,
        revision: record.revision ?? 0,
        readAt: Date.now(),
    };
};

const noCards = (): ShareCards => ({
    cards: [],
    embed: null,
    slotCards: [],
    snapshot: false,
    dataIds: [],
    refused: null,
    single: true,
    snapshotAt: null,
    revision: 0,
    readAt: Date.now(),
});

// A backend whose calls end `FILL_DEADLINE_MS` from now, so a read that fills a cache entry
// outlives a page that stops waiting for it.
export const filling = (backend: SharesBackend): SharesBackend => ({
    ...backend,
    signal: AbortSignal.timeout(FILL_DEADLINE_MS),
});

// Thrown inside the cache for a share dfo-apis does not have, so the cache stores no entry for it.
class NoShare extends Error {
    constructor() {
        super('share not stored');
    }
}

/**
 * `readShareCards`, cached per share for `REVALIDATE_SECONDS`. The cache is stale-while-revalidate
 * and each instance's own.
 * A write made through the site expires the share's entries at once on the instance that served it.
 * Other instances, and a change made directly through dfo-apis, show it after `REVALIDATE_SECONDS`
 * and one more view. A read that started before the write can still store what it read.
 * A failed refresh leaves the old entry in place, so an entry older than `SHARE_CARDS_MAX_AGE_MS`,
 * or of an older record than `seenRevision`, is read again before use. When that read fails, the
 * old entry answers and `library_share_cards_stale` is logged, so an outage serves what the cache
 * has.
 * An id outside `SHARE_ID`, or of no share, stores nothing, so requests for made-up ids add no
 * entries.
 */
export const cachedShareCards = async (
    backend: SharesBackend,
    shareId: string,
    { seenRevision = 0 }: { seenRevision?: number } = {},
): Promise<ShareCards> => {
    if (!SHARE_ID.test(shareId)) {
        return noCards();
    }

    const read = async (id: string) => {
        const cards = await readShareCards(filling(backend), id);

        if (!cards) {
            throw new NoShare();
        }

        return cards;
    };

    try {
        const cached = await unstable_cache(read, ['library-share-cards-v9'], {
            revalidate: REVALIDATE_SECONDS,
            tags: [shareCacheTag(shareId)],
        })(shareId);

        if (
            Date.now() - cached.readAt <= SHARE_CARDS_MAX_AGE_MS &&
            cached.revision >= seenRevision
        ) {
            return cached;
        }

        try {
            return await read(shareId);
        } catch (error) {
            if (!isReadFailure(error)) {
                throw error;
            }

            console.warn('library_share_cards_stale', { share: shareId, code: error.code });

            return cached;
        }
    } catch (error) {
        if (error instanceof NoShare) {
            return noCards();
        }

        throw error;
    }
};

/** `pending`, or a `backend_timeout` once `signal` aborts, while `pending` runs on under its own
 *  deadline to fill its cache entry. */
const untilAborted = <T>(pending: Promise<T>, signal: AbortSignal | undefined): Promise<T> =>
    signal
        ? new Promise<T>((resolve, reject) => {
              const abort = () => reject(new SharesError('backend_timeout', { retryable: true }));

              pending
                  .then(resolve, reject)
                  .finally(() => signal.removeEventListener('abort', abort));

              if (signal.aborted) {
                  abort();
              } else {
                  signal.addEventListener('abort', abort, { once: true });
              }
          })
        : pending;

// Expires every cache entry of the share at once. Next refuses outside a route handler or server
// action, so a refusal is logged and the entries expire after `REVALIDATE_SECONDS`.
const expireShare = (shareId: string): void => {
    try {
        revalidateTag(shareCacheTag(shareId), { expire: 0 });
    } catch (error) {
        console.warn('share_cache_expire_failed', { share: shareId, error: String(error) });
    }
};

/** Read outside the cache. No share, or an id outside the share id pattern, gives a share of no
 *  cards. */
export const freshShareCards = async (
    backend: SharesBackend,
    shareId: string,
): Promise<ShareCards> =>
    (SHARE_ID.test(shareId) && (await readShareCards(filling(backend), shareId))) || noCards();

/**
 * The slot check of a share, through the share's cache entries.
 * A share replaced in dfo-apis can have gained slots, so a slot the cached entry lacks is checked
 * against one fresh read, unless the entry was read during this check or is a card share that has
 * its one card. When the fresh read has the slot, `expire` expires the share's entries.
 * A failed read of the share throws, pinned or not, since dfo-apis serves a slot's card and file
 * whether or not the share's page shows it. With no pin, a slot the page draws passes.
 * A pinned card comes from the cache only when the share's entry has the pin's card and revision,
 * so a cached frame of a card the slot has lost serves nothing. A snapshot's slots keep their
 * cards, so a snapshot pin of another card is 404 `frame_not_served` with no read. A live slot's
 * card can be newer than the entry, so a live pin of another card is read uncached.
 * The check stops waiting once `shares`' signal aborts, and the fills run on under
 * `FILL_DEADLINE_MS`.
 */
export const cachedSlotCheck =
    (shareId: string, expire: (shareId: string) => void = expireShare): SlotCheck =>
    async (shares, slot, pin) => {
        if (slot < 1 || slot > SHARE_MAX_CARDS) {
            return { code: 'not_found', status: 404 };
        }

        const started = Date.now();
        const slotCardOf = (cards: ShareCards) =>
            cards.slotCards.find((page) => page.slot === slot);
        let share = await untilAborted(cachedShareCards(shares, shareId), shares.signal);

        const stale =
            !share.refused &&
            !slotCardOf(share) &&
            share.readAt < started &&
            !(share.single && share.slotCards.length > 0);

        if (stale) {
            share = await untilAborted(freshShareCards(shares, shareId), shares.signal);

            if (slotCardOf(share)) {
                expire(shareId);
            }
        }

        if (share.refused) {
            return refusalFailure(share.refused);
        }

        const card = slotCardOf(share);

        if (!card) {
            return { code: 'not_found', status: 404 };
        }

        if (!pin) {
            return null;
        }

        const held = holdsPin(card.target, pin);

        if (share.snapshot && !held) {
            return { code: 'frame_not_served', status: 404 };
        }

        const read = held ? cachedCardLoad : readSlotTarget;

        return pinLoadFailure(
            await untilAborted(
                read(
                    filling(shares),
                    shareId,
                    { slot, card: pin.card, frame: pin.frame },
                    card.held,
                    { named: true },
                ),
                shares.signal,
            ),
        );
    };
