/**
 * The cache entries that hold what dfo-apis serves for a share, under the
 * share's tag (`shareCacheTag`): the share's cards (`cachedShareCards`), per
 * share, for `REVALIDATE_SECONDS`, and the slot check (`cachedSlotCheck`)
 * that the share's card routes and the Library's CSV route run through them and through each card's load (`cachedCardLoad`).
 *
 * Server-only, without a `server-only` import so `node --test` can load it.
 */

import { revalidateTag, unstable_cache } from 'next/cache.js';

import { asRecord } from '../asRecord.ts';
import {
    readShare,
    SHARE_ID,
    SharesError,
    type ShareRecord,
    type SharesBackend,
} from '../chat/apisShares.ts';
import { SHARE_MAX_CARDS } from '../chat/sharePayload.ts';
import type { Widget } from '../chat/widgets.ts';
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
 * A card a share's page draws from slot `slot` (`pageCards`), as the slot
 * check reads it: the target of its slot (`slotTargetOf`, null for an
 * empty slot and a snapshot slot with no recorded frame) and the card the
 * page holds until the slot fills it. Plain JSON, so the cache can hold it.
 */
export type SlotPageCard = { slot: number; target: SlotTarget | null; held: Widget };

/** A refusal of the share (`card` null) or of one card's slot that a later
 *  read will not change. */
type SlotRefusal = {
    card: string | null;
    status: number | undefined;
    code: string;
    causeCode?: string;
};

/**
 * What the Library and the share's card routes read of a share. `cards` are
 * the cards a card or canvas share shows that draw from a slot, in the
 * Library page's order (`shownPageCards`), a snapshot card whose slot
 * recorded no frame left out; the Library reads them. `slotCards` are the
 * cards the share's page draws from a slot (`pageCards`), of any kind of
 * share, a snapshot card with no recorded frame included; the share's data
 * and refresh routes and the Library's CSV route check a slot against them
 * (`cachedSlotCheck`). `refused` is the share's refusal when a later read
 * will not change it. `dataIds` are the ids of every data card the page
 * shows, held or stored, in page order (`shownDataCardIds`), which find
 * each card's citation in the artifact's `cardCites`. `single` says whether
 * the share is a card share, whose one chart stands for the whole artifact
 * and whose page draws its one card alone (`pageCards`), the card of its
 * first filled slot for a share made through the SDK, true for a share of
 * no cards, `snapshot` whether it is a snapshot, and `snapshotAt`, for a
 * snapshot, whose slots keep their frames, the time it was made. `embed` is
 * the plan of the text after the share's embed frame (`embedPlanOf`), null
 * for a share the Library does not publish. `revision` is the revision of
 * the share record read (0 for no share), and `readAt` when it was read, in
 * milliseconds since the epoch. Plain JSON, so the cache can hold it.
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
        ? {
              card: null,
              status: error.status,
              code: error.code,
              ...(error.causeCode ? { causeCode: error.causeCode } : {}),
          }
        : null;

/**
 * The `ShareCards` of share `shareId`. `cards` holds the cards the share
 * shows from a slot (`shownPageCards`), each with the target its read checks
 * (`slotTargetOf`), and leaves out a snapshot card whose slot recorded no
 * frame. `slotCards` holds every card the page draws that names a slot
 * (`pageCards`), that card included. A share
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

// The cards of a share that shows none: one dfo-apis does not have, or of a
// kind the Library does not publish.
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
        const cached = await unstable_cache(read, ['library-share-cards-v8'], {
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

// `pending`, or a `backend_timeout` once `signal` aborts, while `pending`
// runs on under its own deadline to fill its cache entry.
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

// Expires every cache entry of share `shareId` at once, as a write through
// the site does. Next refuses outside a route handler or server action, so a
// refusal is logged and the entries expire after `REVALIDATE_SECONDS`.
const expireShare = (shareId: string): void => {
    try {
        revalidateTag(shareCacheTag(shareId), { expire: 0 });
    } catch (error) {
        console.warn('share_cache_expire_failed', { share: shareId, error: String(error) });
    }
};

// The share's cards read afresh, outside the cache, under
// `FILL_DEADLINE_MS`: a share dfo-apis does not have, or an id outside the
// share id pattern, gives a share of no cards.
const freshShareCards = async (backend: SharesBackend, shareId: string): Promise<ShareCards> =>
    (SHARE_ID.test(shareId) && (await readShareCards(filling(backend), shareId))) || noCards();

/**
 * The slot check (`SlotCheck`) of share `shareId`, through the share's cache
 * entries, which the share's data and refresh routes and the Library's CSV
 * route run alike. A slot outside 1 to `SHARE_MAX_CARDS`, the most dfo-apis
 * takes, is 404 `not_found` with no read. The share's cards
 * (`cachedShareCards`, `slotCards`) give the card the page draws from the
 * slot. A slot the cached entry lacks is checked against the share read
 * once more, outside the cache, since a share replaced in dfo-apis can have
 * gained slots since the entry was read, unless the entry was read during
 * this check or is a card share (`single`) whose entry holds its one card:
 * the share's kind never changes, and its page, its embed and every card
 * route draw that card alone (`pageCards`), whichever slot holds it. When
 * that read has the slot, `expire` expires the share's entries, so the next
 * request reads the new entry. A slot neither read has, such as a card
 * share's other slots, or a share dfo-apis does not have, is 404
 * `not_found`, and a refusal the entry holds
 * answers as `refusalFailure` maps it. A read of the share that fails
 * throws for a pinned request; an unpinned request is logged as
 * `share_slot_check_unavailable` and passes, so an outage leaves a slot's
 * card and file to dfo-apis, as the routes served them before the check.
 * With no pin, a slot the page draws passes.
 *
 * A pinned request's card load on the pin, read with the pin named, answers
 * as `pinLoadFailure` maps it, 404 `not_found` for a card that draws no rows
 * among them. The load comes from the cache (`cachedCardLoad`) only when the
 * share's entry holds the pin's card, component and revision (`holdsPin`),
 * so a repeat download of a card and frame asks dfo-apis only whether the
 * entry stands (its ETag), and a cached frame
 * of a card the slot no longer holds serves nothing. A snapshot's slots keep
 * their cards, so a snapshot pin of another card, or on a slot that recorded
 * no frame, is 404 `frame_not_served`, with no read. A live slot's card can
 * be newer than the share's entry, so a live pin of another card is read
 * from dfo-apis uncached (`readSlotTarget`), which serves it only when the
 * slot holds it. Both entries fill under `FILL_DEADLINE_MS` (`filling`),
 * and the check stops waiting for any read once `shares`' signal aborts, as
 * a `backend_timeout`, so a stalled streamed body cannot abort a fill.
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
        let share: ShareCards;

        try {
            share = await untilAborted(cachedShareCards(shares, shareId), shares.signal);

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
        } catch (error) {
            if (pin || !isReadFailure(error)) {
                throw error;
            }

            console.warn('share_slot_check_unavailable', {
                share: shareId,
                slot,
                code: error.code,
            });

            return null;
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
