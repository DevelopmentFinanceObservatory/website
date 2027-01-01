import {
    bodyBytes,
    readShareHistory,
    readSlotCard,
    readSlotFile,
    SHARE_ID,
    SharesError,
    type CreateShareBody,
    type ServedEntry,
    type ShareRecord,
    type SharesBackend,
    type SlotCard,
    type SlotPin,
} from '../chat/apisShares.ts';
import { type CanvasCard, type CanvasState, shownCardsOf } from '../chat/canvas.ts';
import type { SavedConversation } from '../chat/history.ts';
import type { StudioShareKind } from '../chat/shareMode.ts';
import { isRetryable } from '../chat/shareRefusal.ts';
import { canvasStateOf, type PayloadWidget, widgetsOf } from '../chat/storedCanvas.ts';
import { type CardRef, type FrameRef, sameFrame, type Widget } from '../chat/widgets.ts';
import { asRecord } from '../asRecord.ts';
import { dropEncodedLength, pick } from '../proxy/headers.ts';
import { problem, type ProblemStatus, requestInvalidProblem } from '../proxy/problem.ts';
import { hasRows, holdsData } from '../share/cardFacts.ts';
import {
    cachedCardLoad,
    CARD_MISMATCH_CODE,
    type CardLoad,
    holdsPin,
    isReadFailure,
    liveReadInFlight,
    loadCards,
    servesTarget,
    slotTargetOf,
} from '../share/cardLoad.ts';
import { EXPORT_DEADLINE_MS, READ_CONCURRENCY, STREAM_CEILING_MS } from '../share/readBudgets.ts';
import { type PinPolicy, type ServedCard, servedCardOf } from '../share/servedCard.ts';
import { withEmbedPins } from './embedHost.ts';
import { gateOf } from './gate.ts';
import {
    BackendError,
    bounded,
    componentReadOf,
    drawnFrame,
    readComponent,
    type LiveBackend,
} from './liveBackend.ts';
import { heldDataCard, type ReadView } from './liveCards.ts';

/**
 * The cards of a share held in dfo-apis, as the share pages draw them, and the check a live share's
 * cards pass before it is made.
 *
 * A share's payload has each slotted data card with `slot`, the 0-based index of the slot that
 * draws it, and none of what it showed. Every card comes from dfo-apis' public slot card route,
 * which draws the slot's card on the frame the slot serves: the pinned frame for a snapshot, and
 * the newest for a live share. The browser fills each card the server did not draw.
 *
 * dfo-apis checks for newer data at most once per 15 minutes. The route's `ETag` and
 * `Cache-Control` pass through, and so does the browser's `If-None-Match`, so a card that has not
 * changed answers 304.
 *
 * No database, React, or path-alias dependency, so `node --test` imports it.
 */

export type SlotDeps = { shares: SharesBackend };

const publicReads = ({ shares }: SlotDeps): LiveBackend => ({
    apisBase: shares.base,
    fetch: shares.fetch,
    firstPartyFetch: shares.firstPartyFetch,
});

const REFRESH_DEADLINE_MS = 75_000;

// A card not read by then is left for the browser to fill, so a slow slot delays the page by this
// much at most.
const PAGE_DEADLINE_MS = 4_000;

// Shorter than a snapshot's, since the browser can fill a live card on current data as well.
const LIVE_PAGE_DEADLINE_MS = 1_500;

const LIVE_FILL_DEADLINE_MS = 10_000;

const CREATE_CHECK_DEADLINE_MS = 15_000;

// Each data card of a live canvas is a slot read that can cost dfo-apis a newest-data check and a
// render, so the cap bounds what one opening costs.
export const LIVE_SHARE_MAX_DATA_CARDS = 20;

const slotCardOf = (
    record: ShareRecord,
    widget: PayloadWidget,
): { slot: number; ref: CardRef } | null => {
    const index = widget['slot'];

    if (!Number.isSafeInteger(index)) {
        return null;
    }

    const slot = (index as number) + 1;
    const card = record.slots.find((entry) => entry.slot === slot)?.card;

    return card
        ? { slot, ref: { component_id: card.component_id, revision: card.revision } }
        : null;
};

const isHeld = (record: ShareRecord, widget: PayloadWidget): boolean =>
    widget.kind !== 'text' && (Number.isSafeInteger(widget['slot']) || record.mode === 'live');

// A share made through the Presentation API (the SDK) has a null payload. It has one card per
// filled slot, held as a table until its slot's card says what it draws.
const slotWidgets = (record: ShareRecord): PayloadWidget[] =>
    record.slots.flatMap(({ slot, card }) =>
        card ? [{ kind: 'table', id: `slot-${slot}`, turn: 1, slot: slot - 1 }] : [],
    );

const pageWidgets = (record: ShareRecord): PayloadWidget[] => {
    const payloadWidgets = widgetsOf(record.payload);

    return payloadWidgets.length ? payloadWidgets : slotWidgets(record);
};

/** `slot` is 1-based. `ref` is null when the slot is empty or the widget names none. */
export type PageCard = { id: string; slot: number | null; ref: CardRef | null; held: Widget };

const pageCardOf = (record: ShareRecord, widget: PayloadWidget): PageCard | null => {
    if (!isHeld(record, widget)) {
        return null;
    }

    const index = widget['slot'];
    const slotted = slotCardOf(record, widget);

    return {
        id: widget.id,
        slot: Number.isSafeInteger(index) ? (index as number) + 1 : null,
        ref: slotted?.ref ?? null,
        held: heldDataCard({ ...widget, turn: widget['turn'] as number }, slotted?.ref),
    };
};

const shownWidgets = (record: ShareRecord) =>
    shownCardsOf({
        kind: record.kind,
        saved: savedOf(
            record,
            pageWidgets(record).map(({ id, kind, turn }) => ({
                id,
                kind,
                turn: typeof turn === 'number' ? turn : 0,
            })),
        ),
    });

const heldPageCards = (record: ShareRecord): PageCard[] =>
    pageWidgets(record).flatMap((widget) => pageCardOf(record, widget) ?? []);

/** A card share shows the first card its canvas shows, and none when that card is a note. */
export const shownPageCards = (record: ShareRecord): PageCard[] => {
    const held = new Map(heldPageCards(record).map((card) => [card.id, card]));

    return shownWidgets(record).flatMap(({ id }) => held.get(id) ?? []);
};

/** The cards a share's page draws from its slots. A card share has one, so its later slots are
 *  drawn and served nowhere. The share page, the embed and every route of the site that serves a
 *  slot read a share's slots through these cards alone. */
export const pageCards = (record: ShareRecord): PageCard[] =>
    record.kind === 'card' ? shownPageCards(record) : heldPageCards(record);

export const shownDataCardIds = (record: ShareRecord): string[] =>
    shownWidgets(record).flatMap(({ id, kind }) => (kind === 'text' ? [] : [id]));

export const createdDataCardIds = (body: CreateShareBody): string[] =>
    shownDataCardIds({
        id: '',
        kind: body.kind,
        mode: body.latest ? 'live' : 'snapshot',
        title: body.title,
        revision: null,
        slots: body.cards.map((card, index) => ({
            slot: index + 1,
            card: { ...card, frame: null },
        })),
        payload: body.payload,
        createdAt: new Date(0).toISOString(),
    });

const savedOf = <Card extends CanvasCard>(
    record: ShareRecord,
    widgets: Card[],
): Omit<SavedConversation, 'widgets'> & CanvasState<Card> =>
    ({
        id: record.id,
        sessionId: null,
        title: record.title ?? '',
        updatedAt: Date.parse(record.createdAt),
        messages: [],
        turnCount: 1,
        layout: {},
        ...asRecord(record.payload),
        ...canvasStateOf(record.payload, widgets),
    }) as Omit<SavedConversation, 'widgets'> & CanvasState<Card>;

// From the share's history, read a page at a time and uncached. A slot is left out when no entry
// matches or a page cannot be read before its entry turns up.
const servedSince = async (
    shares: SharesBackend,
    record: ShareRecord,
): Promise<Partial<Record<number, string>>> => {
    const pending = record.slots.flatMap(({ slot, card }) =>
        card?.frame ? [{ slot, frame: card.frame }] : [],
    );
    const since: Partial<Record<number, string>> = {};
    const seen = new Set<string>();
    let before: string | null = null;

    while (pending.length) {
        let page: { served: ServedEntry[]; next: string | null };

        try {
            page = await readShareHistory(shares, record.id, before);
        } catch (error) {
            console.error('share: the share history could not be read', {
                share: record.id,
                error: error instanceof SharesError ? error.code : String(error),
            });

            break;
        }

        for (const { slot: at, card, firstServedAt } of page.served) {
            const found = pending.findIndex(
                ({ slot, frame }) => slot === at && card !== null && sameFrame(card.frame, frame),
            );

            if (found !== -1) {
                since[at] = firstServedAt;
                pending.splice(found, 1);
            }
        }

        if (page.next === null || seen.has(page.next)) {
            break;
        }

        seen.add(page.next);
        before = page.next;
    }

    return since;
};

const drawnWidget = (load: CardLoad): Widget | null =>
    load.state === 'drawn' || load.state === 'absent' ? (load.widget ?? null) : null;

/**
 * A Studio share from dfo-apis, as its page passes it to the client (`SharedView` in `liveCards.ts`
 * describes the fields).
 *
 * A snapshot's held cards are drawn here, each on the frame the record pins for its slot. A reply
 * on another frame, or of another card, draws nothing. A read not done by `deadlineMs` is stopped.
 * A card that was not drawn stays held and is named in `undrawn`, with the record's pin in `pins`,
 * so the browser asks the refresh route for it. With `read: false` nothing is read, for a caller
 * that reads the slots itself.
 *
 * A live share's cards stay held for the browser unless `readLive` is set. A live read not done by
 * `deadlineMs` runs on under `waitUntil` to fill the cache until `fillMs` after the reads started.
 *
 * `pins` asks for a live card on a named card and frame, as an embed's `?pin=` does. The pin is
 * read only when it names the card the fresh `record` has in that slot (`holdsPin`), so no cached
 * frame of a card the slot has since replaced is drawn. A pin the record lacks or the slot refuses
 * follows `pinPolicy`: `follow` draws the slot's live card, and `hold` names the card in `lost`. A
 * pinned card whose read fails for now keeps its pin, and the browser asks for it under the same
 * policy.
 */
export const readRecordView = async (
    deps: SlotDeps,
    record: ShareRecord,
    {
        deadlineMs: wait,
        fillMs = LIVE_FILL_DEADLINE_MS,
        read = true,
        readLive = false,
        pins: embedPins = {},
        pinPolicy = 'follow',
        waitUntil,
    }: {
        deadlineMs?: number;
        fillMs?: number;
        read?: boolean;
        readLive?: boolean;
        pins?: Record<string, SlotPin>;
        pinPolicy?: PinPolicy;
        waitUntil?: (pending: Promise<unknown>) => void;
    } = {},
): Promise<ReadView> => {
    const live = record.mode === 'live';
    const reading = live ? readLive : read;
    const deadlineMs = wait ?? (live ? LIVE_PAGE_DEADLINE_MS : PAGE_DEADLINE_MS);
    const undrawn: string[] = [];
    const pins: Record<string, SlotPin> = {};
    const drawn: string[] = [];
    const unreadable: string[] = [];
    const lost: string[] = [];
    const slots: Record<string, number> = {};
    const served: Record<string, ServedCard> = {};
    const reads: { id: string; held: Widget; slot: number }[] = [];
    const refusedPins = new Set<string>();
    const honoured: Record<string, SlotPin> = {};
    const paged = new Set(pageCards(record).map(({ id }) => id));
    const placed = pageWidgets(record).flatMap((widget) => {
        const page = pageCardOf(record, widget);

        if (!page) {
            return [widget as unknown as Widget];
        }

        if (page.slot !== null && !paged.has(page.id)) {
            return [];
        }

        const slot = page.ref ? page.slot : null;

        if (slot === null) {
            return page.held;
        }

        slots[widget.id] = slot;

        const pin = live && Object.hasOwn(embedPins, widget.id) ? embedPins[widget.id] : undefined;

        if (pin && holdsPin(slotTargetOf(record, slot), pin)) {
            honoured[widget.id] = pin;
        } else if (pin) {
            // The parent page's frame is of a card the slot no longer has.
            console.warn('share: an embed pin names a card the slot no longer holds', {
                share: record.id,
                slot,
                policy: pinPolicy,
                pinned: pin.card,
            });

            if (pinPolicy === 'hold') {
                lost.push(widget.id);

                return page.held;
            }
        }

        if (reading) {
            reads.push({ id: widget.id, held: page.held, slot });
        }

        return [page.held];
    });

    // During rollback, read the history beside the cards within the same deadline.
    const firstServed =
        live || !reading
            ? {}
            : (record.servedSince ??
              servedSince({ ...deps.shares, signal: AbortSignal.timeout(deadlineMs) }, record));
    // A live card the page missed is filled in the browser, so its lateness is a warning.
    const logged = (slot: number, load: CardLoad) => {
        if (load.state !== 'refused' && load.state !== 'unavailable') {
            return;
        }

        const late = live && (load.code === 'page_deadline' || load.code === 'fill_deadline');

        (late ? console.warn : console.error)('share: a card could not be read', {
            share: record.id,
            mode: record.mode,
            slot,
            error: load.code,
            status: load.status,
        });
    };
    const loads = await loadCards(
        reads,
        async ({ id, held, slot }, signal, confirm): Promise<CardLoad> => {
            const backend = { ...deps.shares, signal };
            const pin = Object.hasOwn(honoured, id) ? honoured[id] : undefined;
            const target = slotTargetOf(record, slot);

            if (!target) {
                return { state: 'absent', reason: 'note' };
            }

            if (pin) {
                const load = await cachedCardLoad(
                    backend,
                    record.id,
                    { slot, card: pin.card, frame: pin.frame },
                    held,
                    { named: true, confirm },
                );

                if (!pinRefused(load)) {
                    return load;
                }

                refusedPins.add(id);
                console.warn('share: the slot refused a pinned card', {
                    share: record.id,
                    slot,
                    policy: pinPolicy,
                    error: load.code,
                    status: load.status,
                });

                if (pinPolicy === 'hold') {
                    return load;
                }
            }

            // The cache is per server instance, so the pins the Library page puts in its embed's
            // URL are what makes the two draw one live frame across instances.
            return cachedCardLoad(backend, record.id, target, held, { confirm });
        },
        live
            ? {
                  deadlineMs,
                  fillMs: Math.max(deadlineMs, fillMs),
                  waitUntil,
                  lateLoad: ({ slot }, load) => logged(slot, load),
              }
            : { deadlineMs },
    );
    const drawnById = new Map<string, Widget>();

    reads.forEach(({ id, slot }, index) => {
        const load = loads[index] as CardLoad;
        const widget = drawnWidget(load);

        if (widget) {
            drawnById.set(id, widget);

            const reference =
                load.state === 'drawn' &&
                servedCardOf(
                    {
                        shareId: record.id,
                        cardId: id,
                        slot,
                        mode: record.mode,
                        shareRevision: record.revision,
                    },
                    { card: load.target.card, frame: load.frame, freshness: load.freshness },
                );

            if (reference) {
                served[id] = reference;
            }

            if (live) {
                drawn.push(id);
            }

            return;
        }

        if (refusedPins.has(id) && pinPolicy === 'hold') {
            lost.push(id);

            return;
        }

        logged(slot, load);

        // The browser fills a live card left undrawn here from the slot's current card.
        if (live) {
            if (load.state === 'absent') {
                unreadable.push(id);
            }

            return;
        }

        undrawn.push(id);

        const target = slotTargetOf(record, slot);

        if (target?.frame) {
            pins[id] = { card: target.card, frame: target.frame };
        }
    });

    const widgets = placed.map((widget) => drawnById.get(widget.id) ?? widget);
    const servedBySlot = await firstServed;
    const servedAt = Object.fromEntries(
        Object.entries(slots).flatMap(([id, slot]) => {
            const at = servedBySlot[slot];

            return at ? [[id, at]] : [];
        }),
    );

    const view: ReadView = {
        id: record.id,
        kind: record.kind as StudioShareKind,
        saved: savedOf(record, widgets as SavedConversation['widgets']),
        live,
        undrawn,
        ...(Object.keys(pins).length ? { pins } : {}),
        ...(live ? { pinPolicy } : {}),
        drawn,
        unreadable,
        lost,
        slots,
        served,
        servedAt,
        createdAt: record.createdAt,
    };

    const kept = Object.entries(honoured).filter(([id]) => !refusedPins.has(id));

    return withEmbedPins(view, Object.fromEntries(kept));
};

const pinRefused = (
    load: CardLoad,
): load is Extract<CardLoad, { state: 'refused' | 'unavailable' }> =>
    load.state === 'refused' || (load.state === 'unavailable' && load.code === CARD_MISMATCH_CODE);

export const readEmbedView = (
    deps: SlotDeps,
    record: ShareRecord,
    {
        pins,
        pinPolicy,
        waitUntil,
    }: {
        pins: Record<string, SlotPin>;
        pinPolicy: PinPolicy;
        waitUntil?: (pending: Promise<unknown>) => void;
    },
): Promise<ReadView> =>
    readRecordView(deps, record, { readLive: true, pins, pinPolicy, waitUntil });

type CardError = { status: 'error'; code: string; retryable?: true };

const errorOf = (error: unknown): CardError => {
    if (error instanceof BackendError || error instanceof SharesError) {
        return {
            status: 'error',
            code: error.code,
            ...(error.retryable ? { retryable: true as const } : {}),
        };
    }

    throw error;
};

const NO_STORE = { 'Cache-Control': 'no-store' };

const notFound = (): Response =>
    problem({
        status: 404,
        code: 'not_found',
        detail: 'There is no such shared card.',
        retryable: false,
        headers: NO_STORE,
    });

export const slotOfQuery = (value: string | null): number | null =>
    value && /^[1-9][0-9]{0,8}$/.test(value) ? Number(value) : null;

export const slotPinOfQuery = (query: URLSearchParams): { pin: SlotPin | null } | null => {
    const values = ['component_id', 'revision', 'spec_id', 'content_version'].map(
        (name) => query.get(name) || null,
    );

    if (values.every((value) => value === null)) {
        return { pin: null };
    }

    const [componentId, revision, specId, contentVersion] = values;

    if (!componentId || !specId || !contentVersion || slotOfQuery(revision) === null) {
        return null;
    }

    return {
        pin: {
            card: { component_id: componentId, revision: Number(revision) },
            frame: { spec_id: specId, content_version: contentVersion },
        },
    };
};

const FILE_NAME = /^[a-z0-9][a-z0-9-]{0,127}$/;

// FastAPI parses a `bool` query parameter through pydantic, which takes these in any case.
const BUNDLE_VALUES = new Map([
    ...['1', 'true', 't', 'yes', 'y', 'on'].map((value) => [value, true] as const),
    ...['0', 'false', 'f', 'no', 'n', 'off'].map((value) => [value, false] as const),
]);

export const bundleOf = (query: URLSearchParams): boolean | undefined =>
    BUNDLE_VALUES.get((query.get('bundle') ?? 'true').toLowerCase());

export const pinInvalidResponse = (): Response =>
    requestInvalidProblem(
        'Pin the file with component_id, revision, spec_id and content_version, or with none.',
        undefined,
        NO_STORE,
    );

// dfo-apis' answer for a share id or slot it does not have, an empty slot, or a note's slot.
const isNoSlot = (error: unknown): boolean =>
    error instanceof SharesError && error.status === 404 && error.code === 'not_found';

/**
 * `GET /api/share/[id]/cards/[cardId]/refresh?slot=`: 200 with `{status, card, frame, freshness}`,
 * where `status` is `redrawn` when dfo-apis drew the card on another frame than its revision's; 304
 * for a matching ETag; 404 without a slot or for one the share does not show; or 200 with `{status:
 * 'error', code, retryable?}`, so one failing card leaves the rest of the page standing.
 *
 * `pin` is the card and frame the page put in the card's URL. Without `pinPolicy`, as for a
 * snapshot, the slot is read as it serves, and an answer on another card or frame is
 * `backend_invalid`. With it, the read names the pin to dfo-apis, and when that fails, `follow`
 * reads the slot once more without the pin and `hold` answers the failure.
 */
export const slotRefreshResponse = async (
    deps: SlotDeps,
    shareId: string,
    slot: number | null,
    checkSlot: SlotCheck,
    ifNoneMatch: string | null = null,
    pin: SlotPin | null = null,
    { pinPolicy = null }: { pinPolicy?: PinPolicy | null } = {},
): Promise<Response> => {
    const shares = { ...deps.shares, signal: AbortSignal.timeout(REFRESH_DEADLINE_MS) };

    if (slot === null) {
        return notFound();
    }

    const answer = (served: SlotCard): Response => {
        const headers = new Headers({ 'Cache-Control': served.cacheControl ?? 'no-cache' });

        if (served.etag) {
            headers.set('ETag', served.etag);
        }

        if (!served.body) {
            return new Response(null, { status: 304, headers });
        }

        const { card, frame: stored } = componentReadOf(served.body);
        const status = sameFrame(stored, drawnFrame(card)) ? 'current' : 'redrawn';

        return Response.json(
            { status, card, frame: served.frame, freshness: served.freshness },
            { headers },
        );
    };
    const serves = (served: SlotCard): boolean =>
        !pin ||
        !served.body ||
        servesTarget({ slot, ...pin }, served, componentReadOf(served.body).card);
    const mismatch = (): Response =>
        Response.json({ status: 'error', code: 'backend_invalid' } satisfies CardError, {
            headers: NO_STORE,
        });

    try {
        const refused = await checkSlot(shares, slot, null);

        if (refused) {
            return refused.status === 404 && refused.code === 'not_found'
                ? notFound()
                : Response.json(
                      {
                          status: 'error',
                          code: refused.code,
                          ...(refused.retryable ? { retryable: true as const } : {}),
                      } satisfies CardError,
                      { headers: NO_STORE },
                  );
        }

        if (pin && pinPolicy) {
            try {
                const named = await readSlotCard(shares, shareId, slot, { ifNoneMatch, pin });

                if (serves(named)) {
                    return answer(named);
                }

                if (pinPolicy === 'hold') {
                    return mismatch();
                }
            } catch (error) {
                if (!isReadFailure(error) || pinPolicy === 'hold') {
                    throw error;
                }
            }

            return answer(await readSlotCard(shares, shareId, slot, { ifNoneMatch }));
        }

        // A live read that the page left running is joined, so the slot is read once.
        const joined = pin ? null : await liveReadInFlight(shareId, slot, shares.signal);

        if (joined?.state === 'read') {
            const { redrawn, card, frame, freshness } = joined;

            return Response.json(
                { status: redrawn ? 'redrawn' : 'current', card, frame, freshness },
                { headers: { 'Cache-Control': 'no-cache' } },
            );
        }

        const served = await readSlotCard(shares, shareId, slot, { ifNoneMatch });

        return serves(served) ? answer(served) : mismatch();
    } catch (error) {
        return isNoSlot(error) ? notFound() : Response.json(errorOf(error), { headers: NO_STORE });
    }
};

const EXPORT_HEADERS = ['content-type', 'content-disposition', 'content-length'];

export const REQUEST_REFUSALS = [400, 404, 422] as const satisfies readonly ProblemStatus[];

export const PASSED_REFUSALS = [
    ...REQUEST_REFUSALS,
    410,
] as const satisfies readonly ProblemStatus[];

type Failure = { code: string; retryable?: boolean; status?: number; retryAfterS?: number };

export const readFailureResponse = ({
    code,
    status,
    retryable,
    retryAfterS,
}: Failure): Response => {
    const answer =
        status === 429 ? 429 : (PASSED_REFUSALS.find((refusal) => refusal === status) ?? 502);

    return problem({
        status: answer,
        code,
        detail:
            answer === 429
                ? 'Too many downloads. Try again shortly.'
                : answer === 502
                  ? "The card's data file could not be read."
                  : 'The card has no data file to serve.',
        retryable: isRetryable({ retryable, status }),
        headers: {
            ...NO_STORE,
            ...(answer === 429 && retryAfterS !== undefined
                ? { 'Retry-After': String(retryAfterS) }
                : {}),
        },
    });
};

export type SlotCheck = (
    shares: SharesBackend,
    slot: number,
    pin: SlotPin | null,
) => Promise<Failure | null>;

/** Any other refusal is a 404 `not_found`: the card has no data to serve, and asking again will not
 *  change that. */
export const refusalFailure = ({ code, status }: { code: string; status?: number }): Failure =>
    PASSED_REFUSALS.some((passed) => passed === status)
        ? { code, status, retryable: false }
        : { code: 'not_found', status: 404 };

export const pinLoadFailure = (load: CardLoad): Failure | null => {
    switch (load.state) {
        case 'refused':
            return refusalFailure(load);
        case 'unavailable':
            return load;
        case 'absent':
            return { code: 'not_found', status: 404 };
        case 'drawn':
            return holdsData(load.widget) && hasRows(load.widget.data)
                ? null
                : { code: 'not_found', status: 404 };
    }
};

/** `body` as it streams, erroring with a `TimeoutError` when a read waits `idleMs` for the next
 *  chunk or the stream runs `ceilingMs` from its first read. Either also calls `abort` to stop the
 *  read upstream. A reader that reads slowly never trips the idle wait. */
const timeBounded = (
    body: ReadableStream<Uint8Array>,
    { idleMs, ceilingMs }: { idleMs: number; ceilingMs: number },
    abort: (reason: unknown) => void,
): ReadableStream<Uint8Array> => {
    const reader = body.getReader();
    let ceiling: ReturnType<typeof setTimeout> | undefined;
    let ended = false;
    const end = () => {
        ended = true;
        clearTimeout(ceiling);
    };
    const timeOut = (controller: ReadableStreamDefaultController<Uint8Array>, reason: unknown) => {
        if (ended) {
            return;
        }

        end();
        controller.error(reason);
        abort(reason);
        reader.cancel(reason).catch(() => {});
    };

    return new ReadableStream<Uint8Array>(
        {
            pull: async (controller) => {
                // The ceiling starts with the first read, so a body nobody reads has no timer.
                ceiling ??= setTimeout(
                    () =>
                        timeOut(
                            controller,
                            new DOMException('The export ran too long.', 'TimeoutError'),
                        ),
                    ceilingMs,
                );

                const stall = new DOMException('The export stalled.', 'TimeoutError');
                let timer: ReturnType<typeof setTimeout> | undefined;
                const stalled = new Promise<never>((_resolve, reject) => {
                    timer = setTimeout(() => reject(stall), idleMs);
                });

                try {
                    const next = await Promise.race([reader.read(), stalled]);

                    if (ended) {
                        return;
                    }

                    if (next.done) {
                        end();
                        controller.close();
                    } else {
                        controller.enqueue(next.value);
                    }
                } catch (error) {
                    if (error === stall) {
                        timeOut(controller, stall);
                    } else if (!ended) {
                        end();
                        controller.error(error);
                    }
                } finally {
                    clearTimeout(timer);
                }
            },
            cancel: (reason) => {
                end();

                return reader.cancel(reason);
            },
        },
        { highWaterMark: 0 },
    );
};

/**
 * `GET
 * /api/share/[id]/cards/[cardId]/data?slot=&format=&bundle=[&component_id=&revision=&spec_id=&content_version=][&name=]`:
 * the rows of the card slot `slot` draws, on the frame the slot serves or, with all four pin
 * values, on that card and frame. `checkSlot` runs before any file read. With `name`, the file is
 * an attachment of that name.
 *
 * The file streams through as dfo-apis sends it, since a bundle can have 250,000 rows.
 * `EXPORT_DEADLINE_MS` covers the pin check and the wait for dfo-apis' headers, and then bounds
 * each wait for the body's next chunk. `STREAM_CEILING_MS` bounds the whole stream.
 *
 * With `whole`, the deadline covers the whole file, read before it is served, so one cut off
 * answers an error: for a file that may be cached publicly or that a reader saves as the share's
 * data. `onAccepted` runs once the request's parameters pass, so a caller starts a read beside the
 * file's and none for a refused request.
 */
export const slotDataResponse = async (
    deps: SlotDeps,
    shareId: string,
    query: URLSearchParams,
    checkSlot: SlotCheck,
    { whole = false, onAccepted }: { whole?: boolean; onAccepted?: () => void } = {},
): Promise<Response> => {
    const slot = slotOfQuery(query.get('slot'));
    const pinned = slotPinOfQuery(query);

    if (slot === null || !SHARE_ID.test(shareId)) {
        return notFound();
    }

    if (!pinned) {
        return pinInvalidResponse();
    }

    const { pin } = pinned;
    const name = query.get('name');

    if (name !== null && !FILE_NAME.test(name)) {
        return requestInvalidProblem(
            'Name the file with lower-case letters, digits and hyphens.',
            undefined,
            NO_STORE,
        );
    }

    const bundle = bundleOf(query);

    if (bundle === undefined) {
        return requestInvalidProblem('Give bundle as true or false.', undefined, NO_STORE);
    }

    const format = query.get('format') ?? 'csv';
    const streamed = whole ? null : new AbortController();
    const timer =
        streamed &&
        setTimeout(
            () => streamed.abort(new DOMException('The export timed out.', 'TimeoutError')),
            EXPORT_DEADLINE_MS,
        );
    const shares = {
        ...deps.shares,
        signal: streamed?.signal ?? AbortSignal.timeout(EXPORT_DEADLINE_MS),
    };

    onAccepted?.();

    try {
        const refused = await checkSlot(shares, slot, pin);

        if (refused) {
            return readFailureResponse(refused);
        }

        const upstream = await readSlotFile(shares, shareId, slot, {
            format,
            bundle: String(bundle),
            pin,
            stream: streamed !== null,
        });
        const headers = new Headers(NO_STORE);

        pick(upstream.headers, EXPORT_HEADERS, headers);
        dropEncodedLength(upstream.headers, headers);

        if (name !== null) {
            headers.set(
                'content-disposition',
                `attachment; filename="${name}.${bundle ? 'zip' : format}"`,
            );
        }

        if (!streamed) {
            return new Response(await bodyBytes(upstream), { headers });
        }

        return new Response(
            upstream.body &&
                timeBounded(
                    upstream.body,
                    { idleMs: EXPORT_DEADLINE_MS, ceilingMs: STREAM_CEILING_MS },
                    (reason) => streamed.abort(reason),
                ),
            { headers },
        );
    } catch (error) {
        if (!(error instanceof BackendError || error instanceof SharesError)) {
            throw error;
        }

        return readFailureResponse(error);
    } finally {
        if (timer) {
            clearTimeout(timer);
        }
    }
};

type BlockedCard = { id: string; reason: 'unknown_component' | 'unsupported_frame' };

const isRefreshableFrame = (frame: FrameRef | null): boolean =>
    frame !== null && (frame.spec_id.startsWith('spec_') || frame.spec_id.startsWith('ops_'));

/**
 * Run before the create, so a share whose cards fail is never made. A card must be one dfo-apis
 * reads publicly and stand on a dataset or derived frame, which a slot can follow to newer data.
 */
export const liveCardsRefusal = async (
    deps: SlotDeps,
    { cards, payload }: Pick<CreateShareBody, 'cards' | 'payload'>,
): Promise<Response | null> => {
    if (cards.length > LIVE_SHARE_MAX_DATA_CARDS) {
        return problem({
            status: 400,
            code: 'live_too_many_cards',
            detail: `A live share holds at most ${LIVE_SHARE_MAX_DATA_CARDS} data cards; this one holds ${cards.length}.`,
            retryable: false,
            extra: { limit: LIVE_SHARE_MAX_DATA_CARDS, count: cards.length },
        });
    }

    const reads = bounded(publicReads(deps), CREATE_CHECK_DEADLINE_MS);
    const gate = gateOf(READ_CONCURRENCY);
    const slotted = widgetsOf(payload).flatMap((widget) => {
        const index = widget['slot'];
        const ref = Number.isSafeInteger(index) ? cards[index as number] : undefined;

        return ref ? [{ id: widget.id, ref }] : [];
    });

    const blockOf = async ({ id, ref }: { id: string; ref: CardRef }) => {
        try {
            const { frame } = await gate(() => readComponent(reads, ref));

            return isRefreshableFrame(frame) ? null : { id, reason: 'unsupported_frame' as const };
        } catch (error) {
            // A 404 is dfo-apis saying the ref names no component it has. Any other refusal says
            // nothing about the card, so the check fails as transient.
            if (error instanceof BackendError && error.status === 404) {
                return { id, reason: 'unknown_component' as const };
            }

            throw error;
        }
    };

    let blocked: BlockedCard[];

    try {
        blocked = (await Promise.all(slotted.map(blockOf))).filter((block) => block !== null);
    } catch (error) {
        console.error('live share: card check failed', {
            error: error instanceof BackendError ? error.code : String(error),
        });

        return problem({
            status: 502,
            code: 'transient_unavailable',
            detail: 'The data cards could not be checked right now. Try again in a minute.',
            retryable: true,
        });
    }

    return blocked.length
        ? problem({
              status: 400,
              code: 'live_cards_blocked',
              detail: 'Some data cards cannot show live data, so the share cannot be live.',
              retryable: false,
              extra: { cards: blocked },
          })
        : null;
};
