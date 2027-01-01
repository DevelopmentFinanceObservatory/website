/**
 * The reads of a share's slot cards. A snapshot's target, and a pinned link's, names a frame, and a
 * reply of another card or frame is `unavailable` and never stored. A live read takes the card its
 * reply names, and the cache keeps it only when that is the target's card.
 * Each view asks dfo-apis whether a cached card still stands, so a withdrawn card is not drawn.
 * With no verdict, the entry is drawn until it is `UNCONFIRMED_CARD_MAX_AGE_MS` old.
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

// Statuses that say the share or its slot is gone or cannot be drawn. Such a refusal is permanent
// unless dfo-apis marks it `retryable`, as it marks a pending frame.
export const PERMANENT_STATUSES: ReadonlySet<number> = new Set([404, 410, 422]);

/** `slot` counts from 1. `frame` is the one a snapshot or pinned link must be drawn on, null for a
 *  live slot. Plain JSON. */
export type SlotTarget = { slot: number; card: CardRef; frame: FrameRef | null };

/**
 * `drawn`: `target.card` is the card the reply names, and its frame is null only for a live slot
 * whose reply names none. `absent`: the read succeeded with nothing to draw.
 * `refused`: a later read will not change it. The card's facts are unknown, so a reader that sums
 * what every card discloses cannot treat it as `absent`. `unavailable`: a transient failure, a read
 * past its deadline, or a reply of another card or frame, so ask again.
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

export type FailedLoad = Extract<CardLoad, { state: 'refused' | 'unavailable' }>;

export const shareCacheTag = (shareId: string): string => `library-share:${shareId}`;

export const isReadFailure = (error: unknown): error is SharesError | BackendError =>
    error instanceof SharesError || error instanceof BackendError;

/** Null when the body's card resolves nothing to draw. Throws `backend_invalid` for a body outside
 *  dfo-apis' component read shape. */
export const drawSlotCard = (held: Widget, body: Record<string, unknown>): Widget | null =>
    widgetFromLiveCard(held, componentReadOf(body).card);

/** Null for an empty slot, and for a snapshot slot with no recorded frame: dfo-apis pins every data
 *  card's frame, so that slot has a note. */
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

/** dfo-apis serves a pin only for the card and revision the slot has. */
export const holdsPin = (target: SlotTarget | null, pin: SlotPin): boolean =>
    target !== null && sameCard(target.card, pin.card);

// A reply that could not be read at all, such as a proxy's page, which a later read can outlive. A
// readable card outside dfo-apis' shape is a `BackendError`.
const isUnreadable = (error: SharesError | BackendError): boolean =>
    error instanceof SharesError && error.code === 'backend_invalid';

/** `refused` for a permanent status or a card outside dfo-apis' shape, unless marked `retryable`.
 *  Every reader of a share's cards classifies a failed read here. */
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

export const CARD_MISMATCH_CODE = 'card_mismatch';

const MISMATCH: FailedLoad = { state: 'unavailable', code: CARD_MISMATCH_CODE, retryable: true };

// Whether `load` leaves open if dfo-apis still serves the card: no answer, a timeout, a 429, a 5xx
// or an unreadable reply. Any other failure is dfo-apis' answer.
const noVerdict = (load: FailedLoad): boolean =>
    load.state === 'unavailable' &&
    load.code !== CARD_MISMATCH_CODE &&
    (load.code === 'backend_invalid' ||
        load.status === undefined ||
        load.status === 408 ||
        load.status === 429 ||
        load.status >= 500);

export const servesTarget = (target: SlotTarget, read: SlotCard, card: LiveCard): boolean =>
    !target.frame ||
    (read.frame !== null &&
        sameFrame(read.frame, target.frame) &&
        card.component_id === target.card.component_id &&
        card.revision === target.card.revision);

/** What the cache keeps of one slot read. `redrawn` says the frame is another than the one the
 *  card's revision is stored on. Plain JSON. */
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

type StoredRefusal = { state: 'refusal'; load: Exclude<CardEntry, ReadEntry>; readAt: number };

// With `named`, the read names the target's card and frame. `known` is an entry of the target: the
// read sends its ETag, and a 304 gives it back.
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

const referenceKey = (shareId: string, target: SlotTarget): string[] => [
    shareId,
    String(target.slot),
    target.card.component_id,
    String(target.card.revision),
    target.frame ? frameKey(target.frame) : 'live',
];

type Flight = {
    read: Promise<CardEntry | FailedLoad>;
    waiters: number;
    stop: AbortController;
};

type Flights = Map<string, Flight>;

// `live` keys the live reads that name no pin by share and slot, for a reader that does not know
// the slot's card. Next bundles this module into each route that imports it, so the maps are on
// `globalThis`, where every copy in the process finds the same two.
const IN_FLIGHT = Symbol.for('dfo-website.share.cardFlights');
const { reads: inFlight, live: liveInFlight } = ((
    globalThis as typeof globalThis & { [IN_FLIGHT]?: { reads: Flights; live: Flights } }
)[IN_FLIGHT] ??= { reads: new Map(), live: new Map() });

const timedOut = (): FailedLoad =>
    failedLoad(new SharesError('backend_timeout', { retryable: true }));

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

/** Shares a read in flight on this instance among every caller of the same reference, so concurrent
 *  cold views make one request. The read runs under its own deadline, so a caller with a short
 *  budget cannot cut it short for another. A failure goes to every caller still waiting and is kept
 *  nowhere. */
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

/** The refresh route joins a page's read of a live slot here, so a card the page left to the
 *  browser is read once. Null when none is in flight. */
export const liveReadInFlight = (
    shareId: string,
    slot: number,
    signal?: AbortSignal,
): Promise<CardEntry | FailedLoad> | null => {
    const flight = liveInFlight.get(`${shareId}/${slot}`);

    return flight ? waitOn(flight, signal) : null;
};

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

/** Reads a slot with no cache. With `named`, the read names the target's card and frame, as a
 *  pinned link does, and otherwise it takes the frame the slot serves. A failed read is a load too,
 *  and any other error throws. */
export const readSlotTarget = async (
    backend: SharesBackend,
    shareId: string,
    target: SlotTarget,
    held: Widget,
    { named = false }: { named?: boolean } = {},
): Promise<CardLoad> => loadOf(await sharedRead(backend, shareId, target, named), target, held);

class Unstored extends Error {
    readonly entry: CardEntry | FailedLoad;

    constructor(entry: CardEntry | FailedLoad) {
        super('card read not stored');
        this.entry = entry;
    }
}

// Raise this when what an entry stores changes, so no page reads an older entry.
const CARD_ENTRY_VERSION = 'v7';

const standsUnconfirmed = ({ readAt }: { readAt: number }): boolean =>
    Date.now() - readAt <= UNCONFIRMED_CARD_MAX_AGE_MS;

const endingBy = (backend: SharesBackend, confirm: AbortSignal | undefined): SharesBackend => {
    const signals = [backend.signal, confirm].filter((signal) => !!signal);

    return { ...backend, signal: signals.length ? AbortSignal.any(signals) : undefined };
};

// The entry once dfo-apis confirms it, or what its answer gives in its place. With no verdict by
// the time `confirm` aborts, the entry stands until it is `UNCONFIRMED_CARD_MAX_AGE_MS` old.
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

// A stored withdrawal cannot be written over during a render, so a card dfo-apis serves after it
// fills an entry of its own, keyed by the withdrawal it follows (`past`).
const cachedEntry = async (
    backend: SharesBackend,
    shareId: string,
    target: SlotTarget,
    named: boolean,
    confirm: AbortSignal | undefined,
    past?: StoredRefusal,
): Promise<CardEntry | FailedLoad> => {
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
 * `readSlotTarget`, cached for `REVALIDATE_SECONDS` under the full reference the read serves, so a
 * caller that checks its target against a fresh share record finds no entry of a card the slot has
 * lost.
 * Never stored: an `unavailable` read, which leaves the last good entry in place; a refusal of a
 * `named` read, whose pin comes from a link, so a renewed frame serves at once; and a live reply of
 * another card than the target's.
 * A cached entry is confirmed with its ETag before it is drawn, and any answer but a 304 stands in
 * its place. With no verdict it is drawn while at most `UNCONFIRMED_CARD_MAX_AGE_MS` old, even if
 * the card was withdrawn since. A 304 writes no entry, so the age runs from the read that filled
 * it.
 */
export const cachedCardLoad = async (
    backend: SharesBackend,
    shareId: string,
    target: SlotTarget,
    held: Widget,
    { named = false, confirm }: { named?: boolean; confirm?: AbortSignal } = {},
): Promise<CardLoad> =>
    loadOf(await cachedEntry(backend, shareId, target, named, confirm), target, held);

export type ValuesLoad =
    | {
          state: 'valued';
          info: CardInfo | undefined;
          values: CardValues;
          freshness: SlotFreshness | null;
      }
    | { state: 'absent'; reason: 'no_data' }
    | FailedLoad;

/** `cachedCardLoad` with no pin, through the same entry, without the cost of drawing the card or
 *  its values table. */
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
        : { state: 'absent', reason: 'no_data' };
};

/**
 * Runs `read` for each item, `READ_CONCURRENCY` at a time, under one signal that ends after
 * `fillMs`. A read not started by then is `unavailable` (`fill_deadline`) and makes no request.
 * The batch answers after `deadlineMs` at most. A read not done by then is `unavailable`
 * (`page_deadline`) in the answer and runs on in `waitUntil`, and `lateLoad` receives what it
 * gives. `confirm` aborts `CONFIRM_SHARE` of the way to `deadlineMs`, so a cached card is drawn in
 * the answer when dfo-apis hangs.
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
