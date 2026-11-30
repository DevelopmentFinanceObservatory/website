/**
 * The reads of a share's slot cards, which the share pages and the Library
 * make, and what one read gives (`CardLoad`).
 *
 * A read targets one slot and the card the share record says it holds
 * (`SlotTarget`). A snapshot's target, and a pinned link's, also names a
 * frame, and the reply must be that card drawn on that frame
 * (`servesTarget`): any other reply is `unavailable` and is never stored. A
 * snapshot read thus gives the frame its record pins or nothing. A live read
 * takes the card its reply names, and the cache keeps it only when that is
 * the target's card.
 *
 * `cachedCardLoad` keeps what one read gave (`CardEntry`) for
 * `REVALIDATE_SECONDS` under the share's tag (`shareCacheTag`), keyed by the
 * full reference of what it serves: share, slot, component, revision and
 * frame, with `live` in the frame's place for a live slot. The entry holds
 * the reply's card as dfo-apis sent it, one set of values, and the card,
 * its rows and its table are drawn from it on each read. A snapshot's
 * target always names its frame, so a snapshot read never reaches a live
 * entry. Reads of one reference in flight at once on an instance share one
 * request (`sharedRead`). `loadCards` runs a batch of reads four at a time
 * under one deadline.
 *
 * Server-only, without a `server-only` import so `node --test` can load it.
 */

import { unstable_cache } from 'next/cache.js';

import {
    readSlotCard,
    SharesError,
    type ShareRecord,
    type SharesBackend,
    type SlotCard,
    type SlotPin,
} from '../chat/apisShares.ts';
import { type CardRef, type FrameRef, sameFrame, type Widget } from '../chat/widgets.ts';
import { gateOf } from '../studio/gate.ts';
import { BackendError, componentReadOf, drawnFrame, type LiveCard } from '../studio/liveBackend.ts';
import { widgetFromLiveCard } from '../studio/liveCards.ts';
import { READ_CONCURRENCY, REVALIDATE_SECONDS } from './readBudgets.ts';
import { freshnessOf, sameCard, type SlotFreshness } from './servedCard.ts';

// dfo-apis statuses that say the share or its slot is gone or cannot be
// drawn. A refusal under one of them is permanent unless dfo-apis marks it
// `retryable`, as it marks a frame that is pending.
export const PERMANENT_STATUSES: ReadonlySet<number> = new Set([404, 410, 422]);

/** One slot read's target: the slot (from 1), the card the share record
 *  says it holds, and, for a snapshot or a pinned link, the frame the card
 *  must be drawn on (null for a live slot). Plain JSON. */
export type SlotTarget = { slot: number; card: CardRef; frame: FrameRef | null };

/**
 * What one slot read gives. `drawn` holds the card drawn from the reply
 * (`widget`), the card the reply names in `target.card`, the frame the
 * reply names (null only for a live slot whose reply names none), and
 * dfo-apis' freshness of that frame. `absent` is a read that succeeded with
 * nothing to draw, a note or a card that resolves no rows. `refused` is a
 * refusal a later read will not change (`PERMANENT_STATUSES`, or a reply
 * outside dfo-apis' shape). The card's facts are unknown, so a reader that
 * sums what every card discloses cannot treat it as `absent`. `unavailable`
 * asks again: a transient failure, a read past its deadline, or a reply of
 * another card or frame than the target's.
 */
export type CardLoad =
    | {
          state: 'drawn';
          target: SlotTarget;
          frame: FrameRef | null;
          freshness: SlotFreshness | null;
          widget: Widget;
      }
    | { state: 'absent'; reason: 'note' | 'no_data'; widget?: Widget }
    | { state: 'refused'; code: string; status: number | undefined }
    | {
          state: 'unavailable';
          code: string;
          status?: number;
          retryable?: boolean;
          retryAfterS?: number;
      };

/** A load of a read that failed. */
export type FailedLoad = Extract<CardLoad, { state: 'refused' | 'unavailable' }>;

/** The cache tag of a share's entries, which a take-down or a switch to
 *  snapshot made through the site expires. */
export const shareCacheTag = (shareId: string): string => `library-share:${shareId}`;

/** Whether `error` is a failed dfo-apis read, which `code` names. */
export const isReadFailure = (error: unknown): error is SharesError | BackendError =>
    error instanceof SharesError || error instanceof BackendError;

/** `held` drawn from a slot card read's body, as the page draws it, or null
 *  when the body's card resolves nothing to draw. A body outside dfo-apis'
 *  component read shape throws `backend_invalid`. */
export const drawSlotCard = (held: Widget, body: Record<string, unknown>): Widget | null =>
    widgetFromLiveCard(held, componentReadOf(body).card);

/** The target of slot `slot` of `record`: the card the slot holds and, for a
 *  snapshot, the frame the record pins. Null for an empty slot, and for a
 *  snapshot slot with no recorded frame: dfo-apis pins every data card's
 *  frame, so that slot holds a note, which has nothing to draw. */
export const slotTargetOf = (record: ShareRecord, slot: number): SlotTarget | null => {
    const held = record.slots.find((entry) => entry.slot === slot)?.card;

    if (!held) {
        return null;
    }

    const card = { component_id: held.component_id, revision: held.revision };

    if (record.mode !== 'snapshot') {
        return { slot, card, frame: null };
    }

    return held.frame ? { slot, card, frame: held.frame } : null;
};

/** Whether `target`, a slot's card as a share record names it, is the card
 *  `pin` names, component and revision: dfo-apis serves a pin only for the
 *  card the slot holds. Null, a slot that holds no card, holds none. */
export const holdsPin = (target: SlotTarget | null, pin: SlotPin): boolean =>
    target !== null && sameCard(target.card, pin.card);

/** The load a failed read gives: `refused` when a later read will not
 *  change it (`PERMANENT_STATUSES` or a reply outside dfo-apis' shape, and
 *  not marked `retryable`), else `unavailable`. Every reader of a share's
 *  cards classifies a failed read here. */
export const failedLoad = (error: SharesError | BackendError): FailedLoad =>
    !error.retryable &&
    (error.code === 'backend_invalid' ||
        (error.status !== undefined && PERMANENT_STATUSES.has(error.status)))
        ? { state: 'refused', code: error.code, status: error.status }
        : {
              state: 'unavailable',
              code: error.code,
              status: error.status,
              retryable: error.retryable,
              retryAfterS: error instanceof SharesError ? error.retryAfterS : undefined,
          };

const MISMATCH: FailedLoad = { state: 'unavailable', code: 'backend_invalid' };

/** Whether `read`, whose body holds `card`, is `target`'s card drawn on its
 *  frame. A target with no frame, a live slot's, takes any reply. */
export const servesTarget = (target: SlotTarget, read: SlotCard, card: LiveCard): boolean =>
    !target.frame ||
    (read.frame !== null &&
        sameFrame(read.frame, target.frame) &&
        card.component_id === target.card.component_id &&
        card.revision === target.card.revision);

/** What one slot read gave and the cache keeps: the reply's card as dfo-apis
 *  sent it, the frame it is drawn on, that frame's freshness, and whether
 *  that is another frame than the one its revision is stored on
 *  (`redrawn`), or a refusal a later read will not change. Plain JSON. */
export type CardEntry =
    | {
          state: 'read';
          card: LiveCard;
          frame: FrameRef | null;
          freshness: SlotFreshness | null;
          redrawn: boolean;
      }
    | Extract<FailedLoad, { state: 'refused' }>;

// One slot read: what it gave, or a failed load. With `named`, the read
// names the target's card and frame (`SlotPin`).
const readEntry = async (
    backend: SharesBackend,
    shareId: string,
    target: SlotTarget,
    named: boolean,
): Promise<CardEntry | FailedLoad> => {
    const pin: SlotPin | null =
        named && target.frame ? { card: target.card, frame: target.frame } : null;

    try {
        const read = await readSlotCard(backend, shareId, target.slot, { pin });

        if (!read.body) {
            // `readSlotCard` returns no body only for a 304.
            throw new SharesError('backend_invalid', { status: 304 });
        }

        const { card, frame: stored } = componentReadOf(read.body);

        if (!servesTarget(target, read, card)) {
            return MISMATCH;
        }

        return {
            state: 'read',
            card,
            frame: read.frame,
            freshness: freshnessOf(read.body['freshness']),
            redrawn: !sameFrame(stored, drawnFrame(card)),
        };
    } catch (error) {
        if (isReadFailure(error)) {
            return failedLoad(error);
        }

        throw error;
    }
};

const frameKey = ({ spec_id, content_version }: FrameRef): string =>
    `${spec_id}@${content_version}`;

// The reference a read of `target` serves, which keys both the cache entry
// and a read in flight.
const referenceKey = (shareId: string, target: SlotTarget): string[] => [
    shareId,
    String(target.slot),
    target.card.component_id,
    String(target.card.revision),
    target.frame ? frameKey(target.frame) : 'live',
];

type Reads = Map<string, Promise<CardEntry | FailedLoad>>;

// The reads in flight on this instance (`reads`), by reference and whether
// the read names its pin, and the live reads of a slot that name none
// (`live`), by share and slot, which a reader that does not know the slot's
// card joins (`liveReadInFlight`). Next bundles this module into each route
// that imports it, so the maps live on `globalThis`, where every copy in the
// process finds the same two.
const IN_FLIGHT = Symbol.for('dfo-website.share.cardReadsInFlight');
const { reads: inFlight, live: liveInFlight } = ((
    globalThis as typeof globalThis & { [IN_FLIGHT]?: { reads: Reads; live: Reads } }
)[IN_FLIGHT] ??= { reads: new Map(), live: new Map() });

/**
 * `readEntry`, shared by every caller that asks for the same reference while
 * a read of it is in flight on this instance, so concurrent cold views of a
 * card make one request. The read runs under the first caller's signal. Its
 * answer, a failure included, goes to every caller waiting on it, and the
 * next call after it settles reads again, so a failure is kept nowhere.
 */
const sharedRead = (
    backend: SharesBackend,
    shareId: string,
    target: SlotTarget,
    named: boolean,
): Promise<CardEntry | FailedLoad> => {
    const key = JSON.stringify([...referenceKey(shareId, target), named]);
    const pending = inFlight.get(key);

    if (pending) {
        return pending;
    }

    const live = !target.frame && !named ? `${shareId}/${target.slot}` : null;
    const read = readEntry(backend, shareId, target, named).finally(() => {
        inFlight.delete(key);

        if (live && liveInFlight.get(live) === read) {
            liveInFlight.delete(live);
        }
    });

    inFlight.set(key, read);

    if (live) {
        liveInFlight.set(live, read);
    }

    return read;
};

/** The read of slot `slot` of live share `shareId` on the frame the slot
 *  serves, naming no pin, in flight on this instance, or null for none. The
 *  refresh route joins it, so a card the page left to the browser while its
 *  read ran on is read once. */
export const liveReadInFlight = (
    shareId: string,
    slot: number,
): Promise<CardEntry | FailedLoad> | null => liveInFlight.get(`${shareId}/${slot}`) ?? null;

// The load `entry` gives for `target`, drawn onto `held`.
const loadOf = (entry: CardEntry | FailedLoad, target: SlotTarget, held: Widget): CardLoad => {
    if (entry.state !== 'read') {
        return entry;
    }

    const { card, frame, freshness } = entry;
    const widget = widgetFromLiveCard(held, card);

    return widget
        ? {
              state: 'drawn',
              target: {
                  ...target,
                  card: { component_id: card.component_id, revision: card.revision },
              },
              frame,
              freshness,
              widget,
          }
        : { state: 'absent', reason: 'no_data' };
};

/**
 * Reads `target`'s slot of share `shareId` and draws `held` from it, with
 * no cache. With `named`, the read names the target's card and frame
 * (`SlotPin`), as a pinned link does; otherwise it reads the frame the slot
 * serves, which for a snapshot is the one its record pins. A reply
 * `servesTarget` refuses is `unavailable` (`backend_invalid`). A drawn live
 * load names the card its reply holds. A failed read is a load too; any
 * other error throws. A read of a reference already in flight waits on it
 * (`sharedRead`).
 */
export const readSlotTarget = async (
    backend: SharesBackend,
    shareId: string,
    target: SlotTarget,
    held: Widget,
    { named = false }: { named?: boolean } = {},
): Promise<CardLoad> => loadOf(await sharedRead(backend, shareId, target, named), target, held);

// Carries a read the cache must not keep out of `unstable_cache`, which
// stores nothing when its function throws.
class Unstored extends Error {
    readonly entry: CardEntry | FailedLoad;

    constructor(entry: CardEntry | FailedLoad) {
        super('card read not stored');
        this.entry = entry;
    }
}

// The version of what a cached `CardEntry` holds. A change to what an entry
// stores takes a new version, so an entry written before it is read by no
// page.
const CARD_ENTRY_VERSION = 'v3';

/**
 * `readSlotTarget`, cached for `REVALIDATE_SECONDS` under `shareCacheTag`,
 * keyed by the entry's version (`CARD_ENTRY_VERSION`) and the full
 * reference the read serves: share, slot, component, revision, and the
 * target's frame (`live` for none). A hit serves exactly that card on that
 * frame, so a caller that checks its target against a fresh share record
 * finds no entry of a card the slot no longer holds. The entry is the
 * read's (`CardEntry`), and the card is drawn onto `held` from it on each
 * call, so every page card of every surface reads one entry. These are
 * stored nowhere: an `unavailable` read, which leaves the last good entry in
 * place; a refusal of a `named` read, whose pin comes from a link, so a
 * link's values fill no entry and a renewed frame serves at once; and a
 * live reply of another card than the target's, which a newer share record
 * names. The cache is stale-while-revalidate, as `unstable_cache` is.
 */
export const cachedCardLoad = async (
    backend: SharesBackend,
    shareId: string,
    target: SlotTarget,
    held: Widget,
    { named = false }: { named?: boolean } = {},
): Promise<CardLoad> => {
    let entry: CardEntry | FailedLoad;

    try {
        entry = await unstable_cache(
            async (): Promise<CardEntry> => {
                const read = await sharedRead(backend, shareId, target, named);

                if (
                    read.state === 'unavailable' ||
                    (named && read.state === 'refused') ||
                    (read.state === 'read' && !sameCard(read.card, target.card))
                ) {
                    throw new Unstored(read);
                }

                return read;
            },
            ['share-card', CARD_ENTRY_VERSION, ...referenceKey(shareId, target)],
            { revalidate: REVALIDATE_SECONDS, tags: [shareCacheTag(shareId)] },
        )();
    } catch (error) {
        if (!(error instanceof Unstored)) {
            throw error;
        }

        entry = error.entry;
    }

    return loadOf(entry, target, held);
};

/**
 * Runs `read` for each item, `READ_CONCURRENCY` at a time, under one signal
 * that ends `fillMs` after the batch starts. A queued read that has not
 * started by then is `unavailable` (`fill_deadline`) and makes no request.
 * The batch answers after `deadlineMs` at most: a read not done by then is
 * `unavailable` (`page_deadline`) in the answer and runs on under the
 * signal, handed to `waitUntil`, and `lateLoad` receives what it gives. A
 * read that throws a failed dfo-apis read gives a refusal when a later read
 * will not change it, else `unavailable` (`failedLoad`); any other error
 * throws.
 */
export const loadCards = async <Item>(
    items: readonly Item[],
    read: (item: Item, signal: AbortSignal) => Promise<CardLoad>,
    {
        deadlineMs,
        fillMs = deadlineMs,
        waitUntil,
        lateLoad,
    }: {
        deadlineMs: number;
        fillMs?: number;
        waitUntil?: (pending: Promise<unknown>) => void;
        lateLoad?: (item: Item, load: CardLoad) => void;
    },
): Promise<CardLoad[]> => {
    const signal = AbortSignal.timeout(fillMs);
    const gate = gateOf(READ_CONCURRENCY);
    const loads = items.map((item) =>
        gate(async (): Promise<CardLoad> => {
            if (signal.aborted) {
                return { state: 'unavailable', code: 'fill_deadline' };
            }

            try {
                return await read(item, signal);
            } catch (error) {
                if (isReadFailure(error)) {
                    return failedLoad(error);
                }

                throw error;
            }
        }),
    );
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<'late'>((resolve) => {
        timer = setTimeout(resolve, deadlineMs, 'late');
    });

    try {
        return await Promise.all(
            loads.map(async (load, index): Promise<CardLoad> => {
                const answer = await Promise.race([load, late]);

                if (answer !== 'late') {
                    return answer;
                }

                const item = items[index] as Item;

                waitUntil?.(
                    load.then(
                        (settled) => lateLoad?.(item, settled),
                        () => lateLoad?.(item, { state: 'unavailable', code: 'fill_failed' }),
                    ),
                );

                return { state: 'unavailable', code: 'page_deadline' };
            }),
        );
    } finally {
        clearTimeout(timer);
    }
};
