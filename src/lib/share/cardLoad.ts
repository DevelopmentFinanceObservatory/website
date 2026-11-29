/**
 * The reads of a share's slot cards, which the share pages and the Library
 * make, and what one read gives (`CardLoad`).
 *
 * A read targets one slot and the card the share record says it holds
 * (`SlotTarget`). A snapshot's target, and a pinned link's, also names a
 * frame, and the reply must be that card drawn on that frame
 * (`servesTarget`): any other reply is `unavailable` and is never stored. A
 * snapshot read thus gives the frame its record pins or nothing. A live
 * slot can move to a newer revision than a cached record names, so a live
 * read takes the card its reply names.
 *
 * `cachedCardLoad` keeps a load's facts for `REVALIDATE_SECONDS` under the
 * share's tag (`shareCacheTag`), keyed by share, slot, card and frame, with
 * `live` in the frame's place for a live slot, and by the page card that
 * draws it. A snapshot's target always
 * names its frame, so a snapshot read never reaches a live entry.
 * `loadCards` runs a batch of reads four at a time under one deadline.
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
import { BackendError, componentReadOf, type LiveCard } from '../studio/liveBackend.ts';
import { widgetFromLiveCard } from '../studio/liveCards.ts';
import { type CardFacts, cardFactsOf } from './cardFacts.ts';
import { READ_CONCURRENCY, REVALIDATE_SECONDS } from './readBudgets.ts';

// dfo-apis statuses that say the share or its slot is gone or cannot be
// drawn. A refusal under one of them is permanent unless dfo-apis marks it
// `retryable`, as it marks a frame that is pending.
export const PERMANENT_STATUSES: ReadonlySet<number> = new Set([404, 410, 422]);

/** One slot read's target: the slot (from 1), the card the share record
 *  says it holds, and, for a snapshot or a pinned link, the frame the card
 *  must be drawn on (null for a live slot). Plain JSON. */
export type SlotTarget = { slot: number; card: CardRef; frame: FrameRef | null };

/**
 * What one slot read gives. `drawn` holds the card's facts on the frame the
 * reply names (null only for a live slot whose reply names none), and the
 * drawn widget its facts come from. `absent` is a read that succeeded with
 * nothing to disclose, a note or a card that resolves no rows, and keeps
 * its drawn widget when it has one. `refused` is a refusal a later read will
 * not change (`PERMANENT_STATUSES`, or a reply outside dfo-apis' shape). The
 * card's facts are unknown, so a reader that sums what every card discloses
 * cannot treat it as `absent`. `unavailable` asks again: a transient
 * failure, a read past its deadline, or a reply of another card or frame
 * than the target's.
 */
export type CardLoad =
    | {
          state: 'drawn';
          target: SlotTarget;
          frame: FrameRef | null;
          facts: CardFacts;
          widget?: Widget;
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

/** Whether a read of `target` can serve `pin`. A snapshot's slots keep their
 *  cards, so a snapshot target, which names a frame, serves only pins of the
 *  card it holds, and null, a slot that holds no card, serves none. A live
 *  slot can move to a newer revision than its record names, so a live
 *  target leaves the pin to dfo-apis. */
export const snapshotHoldsPin = (target: SlotTarget | null, pin: SlotPin): boolean =>
    target !== null &&
    (target.frame === null ||
        (target.card.component_id === pin.card.component_id &&
            target.card.revision === pin.card.revision));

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

const MISMATCH: CardLoad = { state: 'unavailable', code: 'backend_invalid' };

/** Whether `read`, whose body holds `card`, is `target`'s card drawn on its
 *  frame. A target with no frame, a live slot's, takes any reply. */
export const servesTarget = (target: SlotTarget, read: SlotCard, card: LiveCard): boolean =>
    !target.frame ||
    (read.frame !== null &&
        sameFrame(read.frame, target.frame) &&
        card.component_id === target.card.component_id &&
        card.revision === target.card.revision);

/**
 * Reads `target`'s slot of share `shareId` and draws `held` from it. With
 * `named`, the read names the target's card and frame (`SlotPin`), as a
 * pinned link does; otherwise it reads the frame the slot serves, which for
 * a snapshot is the one its record pins. A reply `servesTarget` refuses is
 * `unavailable` (`backend_invalid`). A drawn live load names the card its
 * reply holds. A failed read is a load too; any other error throws.
 */
export const readSlotTarget = async (
    backend: SharesBackend,
    shareId: string,
    target: SlotTarget,
    held: Widget,
    { named = false }: { named?: boolean } = {},
): Promise<CardLoad> => {
    const pin: SlotPin | null =
        named && target.frame ? { card: target.card, frame: target.frame } : null;

    try {
        const read = await readSlotCard(backend, shareId, target.slot, { pin });

        if (!read.body) {
            // `readSlotCard` returns no body only for a 304.
            throw new SharesError('backend_invalid', { status: 304 });
        }

        const { card } = componentReadOf(read.body);

        if (!servesTarget(target, read, card)) {
            return MISMATCH;
        }

        const widget = drawSlotCard(held, read.body);

        if (!widget) {
            return { state: 'absent', reason: 'no_data' };
        }

        const facts = cardFactsOf(widget);

        const served = { component_id: card.component_id, revision: card.revision };

        return facts
            ? {
                  state: 'drawn',
                  target: { ...target, card: served },
                  frame: read.frame,
                  facts,
                  widget,
              }
            : { state: 'absent', reason: widget.kind === 'text' ? 'note' : 'no_data', widget };
    } catch (error) {
        if (isReadFailure(error)) {
            return failedLoad(error);
        }

        throw error;
    }
};

// Carries a load the cache must not keep out of `unstable_cache`, which
// stores nothing when its function throws.
class Unstored extends Error {
    readonly load: CardLoad;

    constructor(load: CardLoad) {
        super('card load not stored');
        this.load = load;
    }
}

const frameKey = ({ spec_id, content_version }: FrameRef): string =>
    `${spec_id}@${content_version}`;

// The part of a held card its facts depend on beside the slot's reply: its
// kind and chart shape (`heldDataCard` keeps no more).
const heldKey = (held: Widget): string =>
    held.kind === 'chart'
        ? `chart:${held.chartType}${held.horizontal ? ':horizontal' : ''}`
        : held.kind;

// The version of what a cached `CardLoad` holds. A change to what an entry
// stores, such as the keys, names or links of `facts.sources`, takes a new
// version, so an entry written before it is read by no page.
const CARD_LOAD_VERSION = 'v2';

/**
 * `readSlotTarget`, cached for `REVALIDATE_SECONDS` under `shareCacheTag`,
 * keyed by the entry's version (`CARD_LOAD_VERSION`), share, slot, card, the
 * target's frame (`live` for none), and the page card `held` stands for: its
 * payload id and shape (`heldKey`). The
 * entry holds the whole load, its drawn widget included, so a page draws its
 * canvas and its data section from one entry. A widget is plain JSON, as a
 * saved conversation stores it. An `unavailable` load is stored
 * nowhere and leaves the last good entry in place, and so is a refusal of a
 * `named` read, whose pin comes from a link, so a link's values fill no entry
 * and a renewed frame serves at once. With `storeRefusal`, a `named` read's
 * refusal is stored under the pin's own key, so a repeated bogus or stale
 * pin makes one read per cache period; a retryable refusal is `unavailable`
 * and stays unstored. The cache is stale-while-revalidate, as
 * `unstable_cache` is.
 */
export const cachedCardLoad = async (
    backend: SharesBackend,
    shareId: string,
    target: SlotTarget,
    held: Widget,
    { named = false, storeRefusal = false }: { named?: boolean; storeRefusal?: boolean } = {},
): Promise<CardLoad> => {
    const key = [
        'share-card',
        CARD_LOAD_VERSION,
        shareId,
        String(target.slot),
        target.card.component_id,
        String(target.card.revision),
        target.frame ? frameKey(target.frame) : 'live',
        held.id,
        heldKey(held),
    ];

    try {
        return await unstable_cache(
            async (): Promise<CardLoad> => {
                const load = await readSlotTarget(backend, shareId, target, held, { named });

                if (
                    load.state === 'unavailable' ||
                    (named && !storeRefusal && load.state === 'refused')
                ) {
                    throw new Unstored(load);
                }

                return load;
            },
            key,
            { revalidate: REVALIDATE_SECONDS, tags: [shareCacheTag(shareId)] },
        )();
    } catch (error) {
        if (error instanceof Unstored) {
            return error.load;
        }

        throw error;
    }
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
