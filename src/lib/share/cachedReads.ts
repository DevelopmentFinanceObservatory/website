/**
 * The cache entries that hold what dfo-apis serves for a share, under the
 * share's tag (`shareCacheTag`): the share's cards (`cachedShareCards`), per
 * share, for `REVALIDATE_SECONDS`, and the pinned data file check
 * (`cachedPinCheck`) that the share's data route and the Library's CSV route
 * run through them and through each card's load (`cachedCardLoad`).
 *
 * Server-only, without a `server-only` import so `node --test` can load it.
 */

import { unstable_cache } from 'next/cache.js';

import { asRecord } from '../asRecord.ts';
import {
    readShare,
    SHARE_ID,
    SharesError,
    type ShareRecord,
    type SharesBackend,
} from '../chat/apisShares.ts';
import type { Widget } from '../chat/widgets.ts';
import {
    pageCards,
    type PinCheck,
    pinLoadFailure,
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

// How long after a batch of reads starts a read (`filling`) may run on to fill
// the cache, after its caller has stopped waiting for it.
export const FILL_DEADLINE_MS = 10_000;

/**
 * A card of a share's page that draws from a slot, as the share's entry
 * keeps it: its payload id, its place among the cards the page shows (from
 * 1), its read's target (`slotTargetOf`), the card the page holds until the slot
 * fills it, and the title the share saved for it. Plain JSON, so the cache
 * can hold it.
 */
export type ShareCard = {
    id: string;
    position: number;
    target: SlotTarget;
    held: Widget;
    title: string | null;
};

/**
 * A card of a share's page that draws from slot `slot` (`pageCards`), as a
 * pin check reads it: the target of its slot (`slotTargetOf`, null for an
 * empty slot and a snapshot slot with no recorded frame) and the card the
 * page holds until the slot fills it. Plain JSON, so the cache can hold it.
 */
export type SlotPageCard = { slot: number; target: SlotTarget | null; held: Widget };

/** A refusal of the share (`card` null) or of one card's slot that a later
 *  read will not change. */
type SlotRefusal = { card: string | null; status: number | undefined; code: string };

/**
 * The cards a card or canvas share's page shows that draw from a slot, in
 * page order, the share's refusal when a later read will not change it,
 * the ids of every data card the page shows, held or stored, in page order
 * (`shownDataCardIds`), which find each card's citation in the artifact's `cardCites`, whether the share is a card share (`single`), whose
 * one chart stands for the whole artifact, and, for a snapshot, whose slots
 * keep their frames, the time it was made. `pageCards` are every card the
 * share's page draws from a slot, of any kind of share, and `snapshot` says
 * whether the share is a snapshot. `embed` is the plan of the text after the
 * share's embed frame (`embedPlanOf`), null for a share the Library does not
 * publish. `revision` is the revision of the share record read (0 for no
 * share), and `readAt` when it was read, in milliseconds since the epoch.
 * Plain JSON, so the cache can hold it.
 */
export type ShareCards = {
    cards: ShareCard[];
    embed: EmbedPlan | null;
    pageCards: SlotPageCard[];
    snapshot: boolean;
    dataIds: string[];
    refused: SlotRefusal | null;
    single: boolean;
    snapshotAt: string | null;
    revision: number;
    readAt: number;
};

// The title the card was renamed to in the share, which the embed shows.
const savedTitle = (payload: unknown, id: string): string | undefined => {
    const title = asRecord(asRecord(payload)?.['titles'])?.[id];

    return typeof title === 'string' && title.trim() ? title : undefined;
};

// The refusal of the share `error` is when a later read will not change it:
// a status of `PERMANENT_STATUSES` that dfo-apis did not mark `retryable`.
// Else null, so a reply outside dfo-apis' shape, which names no status, is
// a failed read the cache does not keep.
const permanentRefusal = (error: unknown): SlotRefusal | null =>
    isReadFailure(error) &&
    !error.retryable &&
    error.status !== undefined &&
    PERMANENT_STATUSES.has(error.status)
        ? { card: null, status: error.status, code: error.code }
        : null;

/**
 * The cards of share `shareId` its page shows that draw from a slot
 * (`shownPageCards`): a card share's one card, and every card a canvas
 * shows, each with the target its read checks (`slotTargetOf`). A snapshot
 * card whose slot recorded no frame is left out. `pageCards` holds every card
 * the page draws from a slot (`pageCards`), of any kind of share. A share
 * dfo-apis refuses in a way a later read will not change is kept in
 * `refused`. Null for a share dfo-apis does not have. Any other failed read
 * throws its `SharesError`.
 */
const readShareCards = async (
    shares: SharesBackend,
    shareId: string,
): Promise<ShareCards | null> => {
    let share: ShareRecord | null;

    try {
        share = await readShare(shares, shareId);
    } catch (error) {
        const refusal = permanentRefusal(error);

        if (refusal) {
            return { ...noCards(), refused: refusal };
        }

        throw error;
    }

    if (!share) {
        return null;
    }

    const record = share;
    const slotted = {
        pageCards: pageCards(record).flatMap(({ slot, held }) =>
            slot === null ? [] : [{ slot, target: slotTargetOf(record, slot), held }],
        ),
        snapshot: record.mode === 'snapshot',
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
        single: record.kind === 'card',
        snapshotAt: record.mode === 'snapshot' ? record.createdAt : null,
        revision: record.revision ?? 0,
        readAt: Date.now(),
    };
};

// The cards of a share that shows none: one dfo-apis does not have, or of a
// kind the Library does not publish.
const noCards = (): ShareCards => ({
    cards: [],
    embed: null,
    pageCards: [],
    snapshot: false,
    dataIds: [],
    refused: null,
    single: true,
    snapshotAt: null,
    revision: 0,
    readAt: Date.now(),
});

// A backend whose calls end `FILL_DEADLINE_MS` from now, so a read that
// fills a cache entry outlives a page that stops waiting for it.
export const filling = (backend: SharesBackend): SharesBackend => ({
    ...backend,
    signal: AbortSignal.timeout(FILL_DEADLINE_MS),
});

// Thrown inside the cache for a share dfo-apis does not have, so the cache
// stores no entry for it.
class NoShare extends Error {
    constructor() {
        super('share not stored');
    }
}

/**
 * `readShareCards`, cached per share under `shareCacheTag` for
 * `REVALIDATE_SECONDS`, the lifetime of the link-preview image. The cache is
 * stale-while-revalidate: the first request after an entry expires is served
 * the old entry and starts a read, and later requests get that read's answer.
 * A switch to snapshot or a take-down made through the site (`PATCH` and
 * `DELETE /api/share/<id>`, and a Library withdrawal) expires every entry
 * under the share's tag at once on the instance that served the write. Other
 * instances, and a change made directly through dfo-apis, show it after
 * `REVALIDATE_SECONDS` and one more view, as any other change does, since the
 * cache is each instance's own. A read that started before the write and ends
 * after it stores what it read, which shows until that entry expires in turn.
 * A failed read throws, stores nothing and leaves the old entry in place.
 * An id outside the share id pattern (`SHARE_ID`) reads nothing, and it and a
 * share dfo-apis does not have give a share of no cards and store nothing, so
 * requests for made-up ids add no entries. Since a refresh that fails, or
 * finds no share, leaves the old entry in place, an entry read more than
 * `SHARE_CARDS_MAX_AGE_MS` ago is checked before use: the share is read
 * again, and that read answers, so a share deleted directly through dfo-apis
 * gives no cards once its entry passes that age. A check that fails is
 * logged as `library_share_cards_stale` and the old entry answers, so an
 * outage serves what the cache holds. An entry of an older record than
 * `seenRevision`, a revision of the share a caller has seen, such as the
 * one an embed of the share found a pin moved on under, is checked the
 * same way, so a page that pins its cards from the entry pins the current
 * cards on every instance. The reads name the caller
 * of the request that fills the entry, as the card entries' do, and run
 * under `FILL_DEADLINE_MS` (`filling`).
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
        const cached = await unstable_cache(read, ['library-share-cards-v7'], {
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

/** The cards a pinned data file route serves: the share's routes every card
 *  the share's page draws from a slot (`page`, `ShareCards.pageCards`), and
 *  the Library's the cards the share shows (`shown`, `ShareCards.cards`). */
type ServedCards = 'page' | 'shown';

const servedCardsOf = (share: ShareCards, served: ServedCards): SlotPageCard[] =>
    served === 'page'
        ? share.pageCards
        : share.cards.map(({ target, held }) => ({ slot: target.slot, target, held }));

// `pending`, or a `backend_timeout` once `signal` aborts, while `pending`
// runs on under its own deadline to fill its cache entry.
const untilAborted = <T>(pending: Promise<T>, signal: AbortSignal | undefined): Promise<T> =>
    signal
        ? new Promise<T>((resolve, reject) => {
              const abort = () => reject(new SharesError('backend_timeout'));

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

/**
 * The pinned data file check (`PinCheck`) of share `shareId` for a route that
 * serves the cards `served` names, through the share's cache entries. The
 * share's cards (`cachedShareCards`) give the served card that draws the
 * slot: 404 `not_found` for a slot none draws, or a share dfo-apis does not
 * have, and a refusal the entry holds as `refusalFailure` maps it. The
 * card's load on the pin, read with the pin named, answers as
 * `pinLoadFailure` maps it, 404 `not_found` for a card that draws no rows
 * among them. The load comes from the cache (`cachedCardLoad`) only when the
 * share's entry holds the pin's card, component and revision (`holdsPin`),
 * so a repeat download of a card and frame reads no card and a cached frame
 * of a card the slot no longer holds serves nothing. A snapshot's slots keep
 * their cards, so a snapshot pin of another card, or on a slot that recorded
 * no frame, is 404 `frame_not_served`, with no read. A live slot's card can
 * be newer than the share's entry, so a live pin of another card is read
 * from dfo-apis uncached (`readSlotTarget`), which serves it only when the
 * slot holds it. Both entries fill under `FILL_DEADLINE_MS` (`filling`),
 * and the check stops waiting for any read once `shares`' signal aborts, as
 * a `backend_timeout`, so a stalled streamed body cannot abort a fill.
 */
export const cachedPinCheck =
    (shareId: string, served: ServedCards): PinCheck =>
    async (shares, slot, pin) => {
        const share = await untilAborted(cachedShareCards(shares, shareId), shares.signal);

        if (share.refused) {
            return refusalFailure(share.refused);
        }

        const card = servedCardsOf(share, served).find((page) => page.slot === slot);

        if (!card) {
            return { code: 'not_found', status: 404 };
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
