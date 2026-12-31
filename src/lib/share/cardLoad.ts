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
 * entry. Each view asks dfo-apis whether the entry's card still stands before
 * it is drawn, so a card dfo-apis has withdrawn is not drawn. When dfo-apis
 * gives no verdict, the entry is drawn for an hour from the read that filled
 * it (`UNCONFIRMED_CARD_MAX_AGE_MS`). A stored withdrawal is asked about in
 * the same way, so a card dfo-apis serves again is drawn at the next view. Reads of one reference in flight at
 * once on an instance share one request under its own deadline (`sharedRead`).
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
import {
    type CardInfo,
    type CardRef,
    type CardValues,
    type FrameRef,
    sameFrame,
    type Widget,
} from '../chat/widgets.ts';
import { VERSION_WITHDRAWN } from '../search/withdrawn.ts';
import { gateOf } from '../studio/gate.ts';
import { BackendError, componentReadOf, drawnFrame, type LiveCard } from '../studio/liveBackend.ts';
import { liveCardValuesOf, widgetFromLiveCard } from '../studio/liveCards.ts';
import {
    CARD_READ_DEADLINE_MS,
    CONFIRM_SHARE,
    READ_CONCURRENCY,
    REVALIDATE_SECONDS,
    UNCONFIRMED_CARD_MAX_AGE_MS,
} from './readBudgets.ts';
import { sameCard, type SlotFreshness } from './servedCard.ts';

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
    | { state: 'absent'; reason: 'note'; widget?: Widget }
    | { state: 'absent'; reason: 'no_data'; freshness?: SlotFreshness | null; widget?: Widget }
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

// Whether a slot's reply could not be read at all, such as a proxy's page,
// which a later read can outlive. A readable card outside dfo-apis' shape is
// a `BackendError` (`componentReadOf`).
const isUnreadable = (error: SharesError | BackendError): boolean =>
    error instanceof SharesError && error.code === 'backend_invalid';

/** The load a failed read gives: `refused` when a later read will not
 *  change it (`PERMANENT_STATUSES` or a card outside dfo-apis' shape, and
 *  not marked `retryable`), else `unavailable`. Every reader of a share's
 *  cards classifies a failed read here. */
export const failedLoad = (error: SharesError | BackendError): FailedLoad =>
    !isUnreadable(error) &&
    !error.retryable &&
    (error.code === 'backend_invalid' ||
        (error.status !== undefined && PERMANENT_STATUSES.has(error.status)))
        ? { state: 'refused', code: error.code, status: error.status }
        : {
              state: 'unavailable',
              code: error.code,
              status: error.status,
              retryable: isUnreadable(error) || error.retryable,
              retryAfterS: error instanceof SharesError ? error.retryAfterS : undefined,
          };

/** The code of a reply that holds another card or frame than the target's. */
export const CARD_MISMATCH_CODE = 'card_mismatch';

const MISMATCH: FailedLoad = { state: 'unavailable', code: CARD_MISMATCH_CODE, retryable: true };

// Whether `load` leaves open if dfo-apis still serves the card: no answer, a
// timeout, a 429, a 5xx or a reply that cannot be read. Any other failure is
// dfo-apis' answer, a reply of another card or frame included.
const noVerdict = (load: FailedLoad): boolean =>
    load.state === 'unavailable' &&
    load.code !== CARD_MISMATCH_CODE &&
    (load.code === 'backend_invalid' ||
        load.status === undefined ||
        load.status === 408 ||
        load.status === 429 ||
        load.status >= 500);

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
 *  (`redrawn`), with the reply's `etag` and the moment it was read
 *  (`readAt`), or a refusal a later read will not change. Plain JSON. */
export type CardEntry =
    | {
          state: 'read';
          card: LiveCard;
          frame: FrameRef | null;
          freshness: SlotFreshness | null;
          redrawn: boolean;
          etag: string | null;
          readAt: number;
      }
    | Extract<FailedLoad, { state: 'refused' }>;

type ReadEntry = Extract<CardEntry, { state: 'read' }>;

// A refusal as the cache keeps it, with the moment it was read.
type StoredRefusal = { state: 'refusal'; load: Exclude<CardEntry, ReadEntry>; readAt: number };

// One slot read: what it gave, or a failed load. With `named`, the read
// names the target's card and frame (`SlotPin`). `known` is an entry of the
// target: the read names its ETag, and a 304 gives it back.
const readEntry = async (
    backend: SharesBackend,
    shareId: string,
    target: SlotTarget,
    named: boolean,
    known: ReadEntry | null,
): Promise<CardEntry | FailedLoad> => {
    const pin: SlotPin | null =
        named && target.frame ? { card: target.card, frame: target.frame } : null;

    try {
        const read = await readSlotCard(backend, shareId, target.slot, {
            pin,
            ifNoneMatch: known?.etag,
        });

        if (!read.body) {
            // `readSlotCard` returns no body only for a 304.
            if (known?.etag) {
                return known;
            }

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
            freshness: read.freshness,
            redrawn: !sameFrame(stored, drawnFrame(card)),
            etag: read.etag,
            readAt: Date.now(),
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

// One read in flight: its answer, how many callers still wait on it, and
// the controller that stops it once none does.
type Flight = {
    read: Promise<CardEntry | FailedLoad>;
    waiters: number;
    stop: AbortController;
};

type Flights = Map<string, Flight>;

// The reads in flight on this instance. `reads` keys them by reference,
// whether the read names its pin, and the ETag it sends. `live` keys the live
// reads that name no pin by share and slot, for a reader that does not know
// the slot's card (`liveReadInFlight`). Next bundles this module into each
// route that imports it, so the maps live on `globalThis`, where every copy
// in the process finds the same two.
const IN_FLIGHT = Symbol.for('dfo-website.share.cardFlights');
const { reads: inFlight, live: liveInFlight } = ((
    globalThis as typeof globalThis & { [IN_FLIGHT]?: { reads: Flights; live: Flights } }
)[IN_FLIGHT] ??= { reads: new Map(), live: new Map() });

// What a caller whose own signal ends before the read answers gets, as a
// read stopped by that signal gives.
const timedOut = (): FailedLoad =>
    failedLoad(new SharesError('backend_timeout', { retryable: true }));

/** `flight`'s answer, or a `backend_timeout` once `signal` aborts first.
 *  The last caller to stop waiting stops the read. */
const waitOn = (
    flight: Flight,
    signal: AbortSignal | undefined,
): Promise<CardEntry | FailedLoad> => {
    if (signal?.aborted) {
        return Promise.resolve(timedOut());
    }

    flight.waiters += 1;

    if (!signal) {
        return flight.read;
    }

    return new Promise((resolve, reject) => {
        const leave = () => {
            flight.waiters -= 1;

            if (flight.waiters === 0) {
                flight.stop.abort(signal.reason);
            }

            resolve(timedOut());
        };

        signal.addEventListener('abort', leave, { once: true });
        flight.read.finally(() => signal.removeEventListener('abort', leave)).then(resolve, reject);
    });
};

/**
 * `readEntry`, shared by every caller that asks for the same reference while
 * a read of it is in flight on this instance, so concurrent cold views of a
 * card make one request. The read runs under its own deadline,
 * `CARD_READ_DEADLINE_MS`, the longest any caller gives it, so a caller with
 * a short budget cannot cut it short for one with a longer budget. Each
 * caller stops waiting when its own signal aborts and gets a
 * `backend_timeout`, and the read stops only once every caller has stopped
 * waiting. Its answer, a failure included, goes to every caller still
 * waiting, and the next call after it settles reads again, so a failure is
 * kept nowhere.
 */
const sharedRead = (
    backend: SharesBackend,
    shareId: string,
    target: SlotTarget,
    named: boolean,
    known: ReadEntry | null = null,
): Promise<CardEntry | FailedLoad> => {
    const key = JSON.stringify([...referenceKey(shareId, target), named, known?.etag ?? null]);
    const pending = inFlight.get(key);

    if (pending) {
        return waitOn(pending, backend.signal);
    }

    if (backend.signal?.aborted) {
        return Promise.resolve(timedOut());
    }

    const live = !target.frame && !named ? `${shareId}/${target.slot}` : null;
    const stop = new AbortController();
    const read = readEntry(
        {
            ...backend,
            signal: AbortSignal.any([stop.signal, AbortSignal.timeout(CARD_READ_DEADLINE_MS)]),
        },
        shareId,
        target,
        named,
        known,
    );
    const flight: Flight = {
        read: read.finally(() => {
            inFlight.delete(key);

            if (live && liveInFlight.get(live) === flight) {
                liveInFlight.delete(live);
            }
        }),
        waiters: 0,
        stop,
    };

    inFlight.set(key, flight);

    if (live) {
        liveInFlight.set(live, flight);
    }

    return waitOn(flight, backend.signal);
};

/** The read of slot `slot` of live share `shareId` on the frame the slot
 *  serves, naming no pin, in flight on this instance, joined until `signal`
 *  aborts (`sharedRead`), or null for none. The refresh route joins it, so
 *  a card the page left to the browser while its read ran on is read once. */
export const liveReadInFlight = (
    shareId: string,
    slot: number,
    signal?: AbortSignal,
): Promise<CardEntry | FailedLoad> | null => {
    const flight = liveInFlight.get(`${shareId}/${slot}`);

    return flight ? waitOn(flight, signal) : null;
};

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
        : { state: 'absent', reason: 'no_data', freshness: entry.freshness };
};

/**
 * Reads `target`'s slot of share `shareId` and draws `held` from it, with
 * no cache. With `named`, the read names the target's card and frame
 * (`SlotPin`), as a pinned link does; otherwise it reads the frame the slot
 * serves, which for a snapshot is the one its record pins. A reply
 * `servesTarget` refuses is `unavailable` (`CARD_MISMATCH_CODE`). A drawn live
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
const CARD_ENTRY_VERSION = 'v6';

// Whether an entry read at `readAt` may stand with no verdict from dfo-apis.
const standsUnconfirmed = ({ readAt }: { readAt: number }): boolean =>
    Date.now() - readAt <= UNCONFIRMED_CARD_MAX_AGE_MS;

// `backend`, whose calls end when `confirm` aborts too.
const endingBy = (backend: SharesBackend, confirm: AbortSignal | undefined): SharesBackend => {
    const signals = [backend.signal, confirm].filter((signal) => !!signal);

    return { ...backend, signal: signals.length ? AbortSignal.any(signals) : undefined };
};

// `entry` once dfo-apis confirms it, or what its answer gives in its place.
// With no verdict (`noVerdict`), by the time `confirm` aborts when one is
// given, the entry stands until it is `UNCONFIRMED_CARD_MAX_AGE_MS` old.
const confirmedEntry = async (
    backend: SharesBackend,
    shareId: string,
    target: SlotTarget,
    named: boolean,
    entry: ReadEntry,
    confirm: AbortSignal | undefined,
): Promise<CardEntry | FailedLoad> => {
    const drawable = standsUnconfirmed(entry);
    const read = await sharedRead(
        drawable ? endingBy(backend, confirm) : backend,
        shareId,
        target,
        named,
        entry,
    );

    return drawable && read.state !== 'read' && noVerdict(read) ? entry : read;
};

// What `cachedCardLoad` draws from: the entry the cache holds for `target`,
// as `confirmedEntry` gives it, or what this call's own read gave. A stored
// withdrawal cannot be written over during a render, so a card dfo-apis serves
// after it fills an entry of its own, keyed by the withdrawal it follows (`past`).
const cachedEntry = async (
    backend: SharesBackend,
    shareId: string,
    target: SlotTarget,
    named: boolean,
    confirm: AbortSignal | undefined,
    past?: StoredRefusal,
): Promise<CardEntry | FailedLoad> => {
    // What this call read, which needs no second read to confirm it.
    const own: { read?: CardEntry } = {};

    try {
        const entry = await unstable_cache(
            async (): Promise<ReadEntry | StoredRefusal> => {
                const read = await sharedRead(backend, shareId, target, named);

                if (
                    read.state === 'unavailable' ||
                    ((named || past) && read.state === 'refused') ||
                    (read.state === 'read' && !sameCard(read.card, target.card))
                ) {
                    throw new Unstored(read);
                }

                own.read = read;

                return read.state === 'read'
                    ? read
                    : { state: 'refusal', load: read, readAt: Date.now() };
            },
            [
                'share-card',
                CARD_ENTRY_VERSION,
                ...referenceKey(shareId, target),
                ...(past ? [`past-${past.readAt}`] : []),
            ],
            { revalidate: REVALIDATE_SECONDS, tags: [shareCacheTag(shareId)] },
        )();

        if (own.read) {
            return own.read;
        }

        if (entry.state === 'read') {
            return await confirmedEntry(backend, shareId, target, named, entry, confirm);
        }

        if (entry.load.code !== VERSION_WITHDRAWN) {
            return entry.load;
        }

        const stands = standsUnconfirmed(entry);
        const bounded = stands ? endingBy(backend, confirm) : backend;
        const read = await cachedEntry(bounded, shareId, target, named, confirm, entry);

        return stands && read.state !== 'read' && noVerdict(read) ? entry.load : read;
    } catch (error) {
        if (!(error instanceof Unstored)) {
            throw error;
        }

        return error.entry;
    }
};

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
 * names. The cache is stale-while-revalidate, as `unstable_cache` is, so
 * an entry can outlive what it holds. A call that finds one first reads the
 * slot naming the entry's ETag: a 304, which dfo-apis answers without drawing
 * the card, draws the entry, and any other answer, such as a withdrawn card's
 * refusal, stands in its place. When dfo-apis gives no verdict
 * (`noVerdict`), before `confirm` aborts when one is given, the entry is drawn
 * while it is at most `UNCONFIRMED_CARD_MAX_AGE_MS` old, a card
 * withdrawn since its read included, and the failed read stands in its place
 * past that. A stored withdrawal stands on the same terms, and gives way to any
 * other answer. A 304 writes no entry, so the age runs from the read that
 * filled the entry, which a page in use makes every `REVALIDATE_SECONDS`.
 */
export const cachedCardLoad = async (
    backend: SharesBackend,
    shareId: string,
    target: SlotTarget,
    held: Widget,
    { named = false, confirm }: { named?: boolean; confirm?: AbortSignal } = {},
): Promise<CardLoad> =>
    loadOf(await cachedEntry(backend, shareId, target, named, confirm), target, held);

/** What a read of a card gives a reader of its info and values alone
 *  (`cachedCardValues`): the card's info and its values, with rows made on
 *  demand, in place of a drawn card, and its frame's freshness. */
export type ValuesLoad =
    | {
          state: 'valued';
          info: CardInfo | undefined;
          values: CardValues;
          freshness: SlotFreshness | null;
      }
    | { state: 'absent'; reason: 'no_data'; freshness?: SlotFreshness | null }
    | FailedLoad;

/** `cachedCardLoad` of `target` with no pin, through the same entry, giving
 *  the info and values of the card it would draw onto `held`
 *  (`liveCardValuesOf`) in place of the card, so neither the card's drawing
 *  nor its values table is made. */
export const cachedCardValues = async (
    backend: SharesBackend,
    shareId: string,
    target: SlotTarget,
    held: Widget,
    { confirm }: { confirm?: AbortSignal } = {},
): Promise<ValuesLoad> => {
    const entry = await cachedEntry(backend, shareId, target, false, confirm);

    if (entry.state !== 'read') {
        return entry;
    }

    const valued = liveCardValuesOf(held, entry.card);

    return valued
        ? { state: 'valued', ...valued, freshness: entry.freshness }
        : { state: 'absent', reason: 'no_data', freshness: entry.freshness };
};

/**
 * Runs `read` for each item, `READ_CONCURRENCY` at a time, under one signal
 * that ends `fillMs` after the batch starts. A queued read that has not
 * started by then is `unavailable` (`fill_deadline`) and makes no request.
 * The batch answers after `deadlineMs` at most: a read not done by then is
 * `unavailable` (`page_deadline`) in the answer and runs on under the
 * signal, handed to `waitUntil`, and `lateLoad` receives what it gives.
 * `confirm` aborts `CONFIRM_SHARE` of the way to `deadlineMs`, so when
 * dfo-apis hangs a cached card is still drawn in the answer. A
 * read that throws a failed dfo-apis read gives a refusal when a later read
 * will not change it, else `unavailable` (`failedLoad`); any other error
 * throws.
 */
export const loadCards = async <Item, Load extends { state: string } = CardLoad>(
    items: readonly Item[],
    read: (item: Item, signal: AbortSignal, confirm: AbortSignal) => Promise<Load>,
    {
        deadlineMs,
        fillMs = deadlineMs,
        waitUntil,
        lateLoad,
    }: {
        deadlineMs: number;
        fillMs?: number;
        waitUntil?: (pending: Promise<unknown>) => void;
        lateLoad?: (item: Item, load: NoInfer<Load> | FailedLoad) => void;
    },
): Promise<(Load | FailedLoad)[]> => {
    const signal = AbortSignal.timeout(fillMs);
    const confirm = AbortSignal.timeout(Math.floor(deadlineMs * CONFIRM_SHARE));
    const gate = gateOf(READ_CONCURRENCY);
    const loads = items.map((item) =>
        gate(async (): Promise<Load | FailedLoad> => {
            if (signal.aborted) {
                return { state: 'unavailable', code: 'fill_deadline' };
            }

            try {
                return await read(item, signal, confirm);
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
            loads.map(async (load, index): Promise<Load | FailedLoad> => {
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
