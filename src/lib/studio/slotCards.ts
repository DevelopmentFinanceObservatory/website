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
import {
    type CardRef,
    type FrameRef,
    sameFrame,
    type TextWidget,
    type Widget,
} from '../chat/widgets.ts';
import type { CanvasBaseline } from './composition.ts';
import type { OwedRemoval } from './owedRemovals.ts';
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
import { freshnessOf, type PinPolicy, type ServedCard, servedCardOf } from '../share/servedCard.ts';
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
 * The cards of a share held in dfo-apis, as the share pages draw them, and
 * the check a live share's cards pass before it is made.
 *
 * A share's payload (src/lib/chat/sharePayload.ts) holds each slotted data
 * card with `slot`, the 0-based index of the slot that draws it, and none of
 * what it showed. `readRecordView` gives every held card its slot's
 * component revision as `ref`, and names its slot in `slots`, which the page
 * puts in each card's refresh and data URLs. Every card, live or snapshot,
 * comes from dfo-apis' public slot card route, which draws the slot's card
 * on the frame the slot serves. A snapshot's slots serve the frames dfo-apis
 * pinned, so its cards are drawn here on the server, within a few seconds.
 * The share page and the embed draw a live share's cards here too, on the
 * frames their slots serve or the frames an embed's `?pin=` names, through
 * the loader's cache (`readLive`). The browser fills each card the server
 * did not draw (`refreshLiveCards`) from
 * `GET /api/share/[id]/cards/[cardId]/refresh?slot=`,
 * whose body is `slotRefreshResponse`. A snapshot's page also reads the
 * share's history, which says since when each slot has shown its frame
 * (`servedAt`), the date a card's citation gives.
 *
 * A live slot serves the newest frame. dfo-apis checks for newer data at
 * most once per 15 minutes and records what it served in the share's
 * history. The route's `ETag` and `Cache-Control` pass through, and so does
 * the browser's `If-None-Match`, so a card that has not changed answers 304.
 *
 * No database, React, or path-alias dependency, so `node --test` imports it.
 */

export type SlotDeps = { shares: SharesBackend };

// The public component reads, which carry no credential.
const publicReads = ({ shares }: SlotDeps): LiveBackend => ({
    apisBase: shares.base,
    fetch: shares.fetch,
});

// A refresh's whole budget: the slot card read.
const REFRESH_DEADLINE_MS = 75_000;

// A share page's whole budget for drawing a snapshot's cards on the server.
// A card not read by then is left for the browser to fill, so a slow slot
// holds the page back by this much at most.
const PAGE_DEADLINE_MS = 4_000;

// A live share page draws its cards on current data, which the browser can
// fill as well, so the page waits less for them than for a snapshot.
const LIVE_PAGE_DEADLINE_MS = 1_500;

// How long after a live share page's reads start a read that missed the
// page runs on to fill the cache for the next view, as a Library page's
// does.
const LIVE_FILL_DEADLINE_MS = 10_000;

// One deadline covers the component reads that check a new live share. 20
// cards read four at a time are five rounds of reads of about 25 milliseconds.
const CREATE_CHECK_DEADLINE_MS = 15_000;

// A viewer opening a live canvas reads one slot card per data card, and
// each read can cost dfo-apis a newest-data check and a render, so the cap
// bounds what one opening costs.
export const LIVE_SHARE_MAX_DATA_CARDS = 20;

type PayloadWidget = Record<string, unknown> & { id: string; kind: string };

const widgetsOf = (payload: unknown): PayloadWidget[] => {
    const widgets = asRecord(payload)?.['widgets'];

    return Array.isArray(widgets)
        ? widgets.filter(
              (widget): widget is PayloadWidget =>
                  asRecord(widget) !== undefined &&
                  typeof widget['id'] === 'string' &&
                  typeof widget['kind'] === 'string',
          )
        : [];
};

// The 1-based slot a payload widget's `slot` index names, with its card.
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

// Held in the payload: every slotted card, and in a live share every data
// card, slotted or not (`slotCanvas`).
const isHeld = (record: ShareRecord, widget: PayloadWidget): boolean =>
    widget.kind !== 'text' && (Number.isSafeInteger(widget['slot']) || record.mode === 'live');

// A share made through the Presentation API (the SDK) holds no widgets of
// the website's own: its payload is null. It has one card per filled
// slot, held as a table until its slot's card says what it draws
// (`widgetFromLiveCard`).
const slotWidgets = (record: ShareRecord): PayloadWidget[] =>
    record.slots.flatMap(({ slot, card }) =>
        card ? [{ kind: 'table', id: `slot-${slot}`, turn: 1, slot: slot - 1 }] : [],
    );

// The widgets a share's page draws: its payload's, or one per filled slot
// for a payload with none.
const pageWidgets = (record: ShareRecord): PayloadWidget[] => {
    const payloadWidgets = widgetsOf(record.payload);

    return payloadWidgets.length ? payloadWidgets : slotWidgets(record);
};

/** A card a share's page draws from a slot: its payload widget's `id`, the
 *  1-based slot the widget names (null when it names none), that slot's card
 *  (`ref`, null when the slot is empty or named none), and the card `held`
 *  until the slot's card fills it. */
export type PageCard = { id: string; slot: number | null; ref: CardRef | null; held: Widget };

// A payload widget the page holds for a slot's card, or null for one it
// draws as saved.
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

// The widgets the share's page shows, in the order its canvas shows them
// (`shownCardsOf`), each with its payload kind.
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

// Every card a share's payload holds for a slot, in page order.
const heldPageCards = (record: ShareRecord): PageCard[] =>
    pageWidgets(record).flatMap((widget) => pageCardOf(record, widget) ?? []);

/** The cards of `heldPageCards` the share shows, in the order its canvas
 *  shows them (`shownCardsOf`). A card share shows the first card its canvas
 *  shows, and none when that card is a note. The Library page and the
 *  Library share check read a share's cards here. */
export const shownPageCards = (record: ShareRecord): PageCard[] => {
    const held = new Map(heldPageCards(record).map((card) => [card.id, card]));

    return shownWidgets(record).flatMap(({ id }) => held.get(id) ?? []);
};

/** The cards a share's page draws from its slots, in page order: a card
 *  share's one card (`shownPageCards`), so its later slots are drawn and
 *  served nowhere, and every card a conversation or canvas share holds for a
 *  slot, a share slotted under an older rule included. The share page, the
 *  embed and every route that serves a slot read a share's slots through
 *  these cards alone (`readRecordView`, `cachedSlotCheck`). */
export const pageCards = (record: ShareRecord): PageCard[] =>
    record.kind === 'card' ? shownPageCards(record) : heldPageCards(record);

/** The ids of the data cards the share's page shows, held or stored, in the
 *  order of `shownPageCards`. A Library artifact stores one citation per
 *  such card, in this order, each naming the card's id
 *  (`LibraryArtifact.cardCites`). */
export const shownDataCardIds = (record: ShareRecord): string[] =>
    shownWidgets(record).flatMap(({ id, kind }) => (kind === 'text' ? [] : [id]));

/** `shownDataCardIds` of the share `body` makes, read from the body before
 *  dfo-apis holds the share, so the Library's publish names each card it
 *  cites by the id the share's page reads (`keyedCites`). */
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

const stringsOf = (value: unknown): string[] | undefined =>
    Array.isArray(value) && value.every((item) => typeof item === 'string') ? value : undefined;

const isNumberRecord = (value: unknown): value is Record<string, number> => {
    const record = asRecord(value);

    return record !== undefined && Object.values(record).every((item) => typeof item === 'number');
};

// A payload's composition baseline, or undefined for one that is missing or
// malformed, which the canvas reads as no baseline.
const baselineOf = (value: unknown): CanvasBaseline | undefined => {
    const canvas = asRecord(value);
    const ids = stringsOf(canvas?.['ids']);
    const compositionId = canvas?.['compositionId'];
    const revision = canvas?.['revision'];
    const pinned = canvas?.['pinned'];
    const revisions = canvas?.['revisions'];

    if (
        !ids ||
        !(compositionId === null || typeof compositionId === 'string') ||
        typeof revision !== 'number' ||
        (pinned !== undefined && !stringsOf(pinned)) ||
        (revisions !== undefined && !isNumberRecord(revisions))
    ) {
        return undefined;
    }

    return {
        compositionId,
        revision,
        ids,
        ...(pinned === undefined ? {} : { pinned: pinned as string[] }),
        ...(revisions === undefined ? {} : { revisions: revisions as Record<string, number> }),
    };
};

const owedOf = (value: unknown): OwedRemoval[] | undefined =>
    Array.isArray(value) &&
    value.every((entry) => {
        const owed = asRecord(entry);

        return (
            typeof owed?.['id'] === 'string' &&
            (owed['revision'] === null || typeof owed['revision'] === 'number')
        );
    })
        ? (value as OwedRemoval[])
        : undefined;

const textCardsOf = (value: unknown): TextWidget[] | undefined =>
    Array.isArray(value)
        ? value.filter((card): card is TextWidget => {
              const text = asRecord(card);

              return text?.['kind'] === 'text' && typeof text['id'] === 'string';
          })
        : undefined;

// The fields of a share's payload that decide which cards its canvas shows
// (canvasWidgetsOf), with `widgets` in place of its own. A field that is
// missing or malformed reads as a save without it: no pins, removals,
// baseline, local or owed cards, grace, or text cards.
const canvasStateOf = <Card extends CanvasCard>(
    payload: unknown,
    widgets: Card[],
): CanvasState<Card> => {
    const saved = asRecord(payload);
    const graceTurn = saved?.['graceTurn'];

    return {
        widgets,
        pinnedIds: stringsOf(saved?.['pinnedIds']) ?? [],
        removedIds: stringsOf(saved?.['removedIds']) ?? [],
        graceIds: stringsOf(saved?.['graceIds']),
        graceTurn: typeof graceTurn === 'number' ? graceTurn : undefined,
        textCards: textCardsOf(saved?.['textCards']),
        canvas: baselineOf(saved?.['canvas']),
        localIds: stringsOf(saved?.['localIds']),
        owedRemovals: owedOf(saved?.['owedRemovals']),
    };
};

// The canvas a share's payload holds, with `widgets`, cards of any shape the
// canvas rules read, in place of its own and its canvas fields read by
// canvasStateOf. Fields a payload leaves out, as an SDK share's leaves them
// all, read as an empty canvas named by the share's title.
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

// When each slot of a snapshot began to show the frame it serves, by slot:
// the newest entry of the share's history with that slot and frame. The
// history is read a page at a time until every framed slot has its entry
// or the history ends, or names a page it has already given. A slot is left
// out when no entry matches, or when a page cannot be read (the page deadline
// included) before its entry turns up. The walk is uncached, so every
// snapshot view makes at least one history read, beside cached card reads.
const servedSince = async (
    shares: SharesBackend,
    record: ShareRecord,
): Promise<Map<number, string>> => {
    const pending = record.slots.flatMap(({ slot, card }) =>
        card?.frame ? [{ slot, frame: card.frame }] : [],
    );
    const since = new Map<number, string>();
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
                since.set(at, firstServedAt);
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

// What a card's load leaves on the page: the drawn widget, or none.
const drawnWidget = (load: CardLoad): Widget | null =>
    load.state === 'drawn' || load.state === 'absent' ? (load.widget ?? null) : null;

/**
 * A Studio share from dfo-apis, as its page passes it to the client before
 * it adds the address the share is cited by. Every held card of a filled
 * slot has that slot's card as `ref`, and `slots` names each one's slot. A
 * share whose payload holds no widgets has one card per filled slot. Of the
 * cards that name a slot, the view holds only those of `pageCards`, so a
 * card share's page and embed draw its one card, the card of its first
 * filled slot for a share made through the SDK, and no other slot's card.
 * `served` names the card each slot read drew (`ServedCard`): the
 * component, revision and frame the slot served, which the card's download
 * and data link name, so the file holds the values the card shows.
 *
 * A snapshot's held cards are drawn here from their slots' cards
 * (`loadCards` over `cachedCardLoad`), each on the frame the record pins for
 * its slot: the frame of the card's revision for a share made as a
 * snapshot, and the frame the slot served at the switch for a live share
 * made a snapshot. A reply on another frame, or of another card, draws
 * nothing. `servedAt` gives each held card of a snapshot the moment its
 * slot began to show that frame, from the share's history read a page at a
 * time; a card is left out when no entry matches or a page it needs cannot
 * be read. A snapshot's reads share `deadlineMs`, and a read not done by
 * then is stopped, so a queued read that has not started makes no request.
 * A snapshot card whose read fails, is not done by then or draws nothing,
 * such as a slot that recorded no frame, stays held and is named in
 * `undrawn`, so the browser asks the refresh route for it, and a failure is
 * logged. `pins` names the card and frame the record pins for each undrawn
 * card, which its refresh URL carries for the route to check the slot's
 * answer against. With `read: false` a snapshot's cards stay held too and
 * no history is read, for a caller that reads the slots itself.
 * A snapshot's frames never change, so a second view within the cache's
 * period draws from the cache, once dfo-apis confirms each card by its ETag.
 *
 * A live share's cards stay held for the browser, unless `readLive` is set:
 * then each slotted card is drawn here on the frame its slot serves, through
 * the loader's cache (`cachedCardLoad`, keyed `live`), so a second view
 * within the cache's period draws from the cache on the same terms. A drawn card is named in `drawn`.
 * A card whose slot's card draws nothing is named in `unreadable`, which
 * the canvas shows as the browser would after its own read. The browser
 * reads the other data cards, each from the slot's current card, or on its
 * pin when `pins` names one. A live read not done by `deadlineMs` runs on
 * under `waitUntil` to fill the cache until `fillMs` after the reads
 * started, and is stopped then.
 *
 * A live card `pins` names, by payload id, as an embed's `?pin=` does, asks
 * for that card and frame; a snapshot's cards draw the frames its record
 * pins and take no pin. `record` is the caller's fresh read of the share,
 * and the pin is read (`named`, keyed by its card, revision and frame) only
 * when it names the card the record holds in the card's slot, component and
 * revision (`holdsPin`), so no cached frame of a card the slot has since
 * replaced is drawn. A pin the record does not hold, or that the slot refuses or
 * answers with another card or frame, is lost and logged as a warning, and
 * `pinPolicy` says what the card shows: `follow` draws the slot's live
 * card, as the refresh route's fallback does; `hold` names the card in
 * `lost`, which the canvas shows as moved on, with no read of its own. A
 * refusal of a named read is stored nowhere. A pinned card whose named read
 * fails for now stays held with its pin (`withEmbedPins`), and the browser
 * asks for it on its pin under the same policy.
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
    // The live cards whose pin the slot refused.
    const refusedPins = new Set<string>();
    // The live cards a pin asks for that the record holds (`holdsPin`).
    const honoured: Record<string, SlotPin> = {};
    const paged = new Set(pageCards(record).map(({ id }) => id));
    const placed = pageWidgets(record).flatMap((widget) => {
        const page = pageCardOf(record, widget);

        if (!page) {
            return [widget as unknown as Widget];
        }

        // A card share shows its one card alone (`pageCards`), so the page
        // draws no other slot's card.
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
            // The parent page's frame is of a card the slot no longer holds.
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

    // Read beside the cards, within the same deadline.
    const firstServed =
        live || !reading
            ? Promise.resolve(new Map<number, string>())
            : servedSince({ ...deps.shares, signal: AbortSignal.timeout(deadlineMs) }, record);
    // A live card the page missed is filled in the browser, so its lateness
    // is a warning.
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
                // A snapshot slot with no recorded frame holds a note.
                return { state: 'absent', reason: 'note' };
            }

            if (pin) {
                // A refusal of the named read is stored nowhere
                // (`cachedCardLoad`), so a renewed frame serves at once.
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

            // The cache is per server instance, so a Library page and the
            // embed it frames draw one live frame only when one instance
            // serves both. The pins the page puts in the embed's URL carry
            // that agreement across instances.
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

        // The browser fills every live data card outside `drawn`,
        // `unreadable` and `lost` from the slot's current card, so a live
        // card left undrawn here needs no name, and no pin from the record. A
        // card whose honoured pin the slot did not refuse keeps that pin
        // (`withEmbedPins` below).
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
            const at = servedBySlot.get(slot);

            return at ? [[id, at]] : [];
        }),
    );

    const view: ReadView = {
        id: record.id,
        kind: record.kind as StudioShareKind,
        // Every widget keeps the turn its payload widget has.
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

// Whether a pinned read says the slot does not serve the pin: a refusal, or
// a reply of another card or frame (`servesTarget`).
const pinRefused = (
    load: CardLoad,
): load is Extract<CardLoad, { state: 'refused' | 'unavailable' }> =>
    load.state === 'refused' || (load.state === 'unavailable' && load.code === CARD_MISMATCH_CODE);

/** The view an embed (/embed/<id>) draws: its live cards read here through
 *  the cache, as the share page reads them, each card `pins` names on its
 *  pin, the frame the page framing the embed served, under `pinPolicy`. */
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

// `cause` is the refusal's `cause.code`, by which the browser tells withdrawn
// data (`isWithdrawnRefusal`).
type CardError = { status: 'error'; code: string; cause?: string; retryable?: true };

const errorOf = (error: unknown): CardError => {
    if (error instanceof BackendError || error instanceof SharesError) {
        return {
            status: 'error',
            code: error.code,
            ...(error.causeCode ? { cause: error.causeCode } : {}),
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

/** The slot a card route's `slot` query names (from 1), or null for none
 *  or anything but a whole number from 1. The share page puts each card's
 *  slot in its URLs (`SharedView.slots`), so a route reads the slot alone. */
export const slotOfQuery = (value: string | null): number | null =>
    value && /^[1-9][0-9]{0,8}$/.test(value) ? Number(value) : null;

/** The pin a query names: `component_id`, `revision`, `spec_id` and
 *  `content_version`, all four (`{pin}`) or none (`{pin: null}`). Null for
 *  any other set, or a revision that is not a whole number from 1. */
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

// A file name `slotDataResponse` takes in `name`: an artifact slug, with the
// card's position after a hyphen where the artifact has more than one.
const FILE_NAME = /^[a-z0-9][a-z0-9-]{0,127}$/;

// The `bundle` values dfo-apis reads as a boolean, in any case: FastAPI
// parses a `bool` query parameter through pydantic, which takes these.
const BUNDLE_VALUES = new Map([
    ...['1', 'true', 't', 'yes', 'y', 'on'].map((value) => [value, true] as const),
    ...['0', 'false', 'f', 'no', 'n', 'off'].map((value) => [value, false] as const),
]);

/** The 400 `request_invalid` of a query that names some of the pin values
 *  and not the others (`slotPinOfQuery` null). */
export const pinInvalidResponse = (): Response =>
    requestInvalidProblem(
        'Pin the file with component_id, revision, spec_id and content_version, or with none.',
        undefined,
        NO_STORE,
    );

// dfo-apis' answer for a share id or slot it does not have, an empty slot,
// or a note's slot.
const isNoSlot = (error: unknown): boolean =>
    error instanceof SharesError && error.status === 404 && error.code === 'not_found';

/**
 * `GET /api/share/[id]/cards/[cardId]/refresh?slot=`. The card slot `slot`
 * of the share draws: 404 without a slot, for a slot the share does not show
 * (`checkSlot`, which the route gives, run before any slot read), such as a
 * card share's later slots, or when dfo-apis has no such share or
 * card-holding slot. Another failure of the check answers as a read's does.
 * Otherwise 200 with `{status, card, frame, freshness}`, where `status` is
 * `current` when the card stands on its revision's own frame and `redrawn`
 * when dfo-apis drew it on another, `frame` is the frame the slot drew it on
 * (null for a note) and `freshness` dfo-apis' word on that frame, under
 * dfo-apis' `ETag` and `Cache-Control`; 304 when `ifNoneMatch` names that
 * ETag; or 200 with `{status: 'error', code, cause?, retryable?}`, so one failing
 * card leaves the rest of the page standing. The card id names the card to
 * its reader only. The browser makes the card's reference (`ServedCard`)
 * from `card` and `frame`. Without a pin, a live read of the slot in flight
 * on this instance, such as one a page left running past its deadline, is
 * joined (`liveReadInFlight`) and answered with no `ETag`, so the slot is
 * read once.
 *
 * `pin` is the card and frame the page rendered into the card's URL
 * (`SharedView.pins`). Without `pinPolicy`, as for a snapshot's record pin
 * or no pin, the route makes one read of the slot as it serves, which for a
 * snapshot slot is the frame dfo-apis pinned, and names no pin to dfo-apis.
 * With a pin, that answer must be the pin's card on the pin's frame
 * (`servesTarget`, as the page's own reads check), and any other is
 * `{status: 'error', code: 'backend_invalid'}`.
 *
 * With `pinPolicy` and a pin, which a live card's URL carries for a pin the
 * Library's artifact page names (`withEmbedPins`), the read names the pin
 * (`readSlotCard`), and an answer that serves it is the card. When that read
 * fails, or answers another card or frame, `follow` reads the slot once more
 * without the pin and answers that reply as the live card, current or
 * redrawn, so the card draws live data, and only a failure of that second
 * read is the card's error. `hold` answers the failure as the card's error,
 * dfo-apis' `frame_not_served` or `frame_expired` among them, and
 * `backend_invalid` for another card or frame.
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
            { status, card, frame: served.frame, freshness: freshnessOf(served.body['freshness']) },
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
        // The route makes its own reads of a pin, so the check asks only
        // whether the share shows the slot.
        const refused = await checkSlot(shares, slot, null);

        if (refused) {
            return refused.status === 404 && refused.code === 'not_found'
                ? notFound()
                : Response.json(
                      {
                          status: 'error',
                          code: refused.code,
                          ...(refused.causeCode ? { cause: refused.causeCode } : {}),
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
                // A failed pinned read falls back to the live card under
                // `follow`, and is the card's error under `hold`.
                if (!isReadFailure(error) || pinPolicy === 'hold') {
                    throw error;
                }
            }

            return answer(await readSlotCard(shares, shareId, slot, { ifNoneMatch }));
        }

        // A live read of the slot that the page left running is joined, so
        // the slot is read once. A failed one leaves the route its own read.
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

// The statuses with which dfo-apis refuses an export request itself: a
// format it cannot write, or rows that are gone.
export const REQUEST_REFUSALS = [400, 404, 422] as const satisfies readonly ProblemStatus[];

// The statuses a data file's refusal answers under as dfo-apis gave them:
// the request refusals, and 410, a slot or frame gone for good.
export const PASSED_REFUSALS = [
    ...REQUEST_REFUSALS,
    410,
] as const satisfies readonly ProblemStatus[];

type Failure = {
    code: string;
    causeCode?: string;
    retryable?: boolean;
    status?: number;
    retryAfterS?: number;
};

/**
 * A data file route's answer to a failed read: a refusal dfo-apis made of
 * the request itself (`PASSED_REFUSALS`), `frame_not_served` (404) and
 * `frame_expired` (410) among them, under its own status, a 429 with its
 * `Retry-After`, and 502 for any other fault. It names dfo-apis' own cause in
 * `cause`. Never stored, so a browser does not save it as the file.
 */
export const readFailureResponse = ({
    code,
    causeCode,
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
        ...(causeCode ? { extra: { cause: causeCode } } : {}),
        headers: {
            ...NO_STORE,
            ...(answer === 429 && retryAfterS !== undefined
                ? { 'Retry-After': String(retryAfterS) }
                : {}),
        },
    });
};

/**
 * A card route's check of slot `slot`, run before the slot's card or file is
 * read: null when the share shows a card from the slot and, given `pin`, the
 * slot serves the pin's card on the pin's frame, else the failure the route
 * answers (`readFailureResponse`), 404 `not_found` for a slot the share does
 * not show. A failed read may throw its `SharesError` or `BackendError`
 * instead. The data route's file carries no frame of its own, so this check
 * is what holds dfo-apis to the pin.
 */
export type SlotCheck = (
    shares: SharesBackend,
    slot: number,
    pin: SlotPin | null,
) => Promise<Failure | null>;

/** A refusal as a data file route answers it: under its own status when it
 *  is one of `PASSED_REFUSALS`, and 404 `not_found` otherwise,
 *  a card outside dfo-apis' shape (`backend_invalid`) included, since it has
 *  no data to serve and asking again will not change that. */
export const refusalFailure = ({
    code,
    causeCode,
    status,
}: Pick<Failure, 'code' | 'causeCode' | 'status'>): Failure =>
    PASSED_REFUSALS.some((passed) => passed === status)
        ? { code, ...(causeCode ? { causeCode } : {}), status, retryable: false }
        : { code: 'not_found', status: 404 };

/** The `SlotCheck` a card's load on the pin gives: null for a load that
 *  draws rows, 404 `not_found` for one that draws none (a note, or no
 *  values on the pin's frame), and the failure otherwise, a refusal as
 *  `refusalFailure` maps it. A reply of another card or frame is
 *  `unavailable` with `card_mismatch` (`servesTarget`). */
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

/** `body` as it streams, read from upstream only as its reader asks, and
 *  erroring with a `TimeoutError` when a read waits `idleMs` for the next
 *  chunk or the stream runs `ceilingMs` from its first read, either of
 *  which also calls `abort` to stop the read upstream. Each chunk starts
 *  the idle wait afresh, and a reader that reads slowly never trips it. */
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
                // The ceiling starts with the first read, so a body nobody
                // reads holds no timer.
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

                    // The ceiling errored the stream while this read waited.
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
        // Nothing is read from dfo-apis before the reader asks for it.
        { highWaterMark: 0 },
    );
};

/**
 * `GET /api/share/[id]/cards/[cardId]/data?slot=&format=&bundle=[&component_id=&revision=&spec_id=&content_version=][&name=]`.
 * 404 without a slot. The rows of the card slot `slot` draws, in every
 * format and as a bundle or a bare file, from dfo-apis' slot data route: on
 * the frame the slot serves (for a live share, the newest; for a snapshot,
 * the one pinned), or, with all four pin values, on that card and frame,
 * which dfo-apis serves only when the slot served the card on it (404
 * `frame_not_served` otherwise, 410 `frame_expired` for a frame DFO no
 * longer holds). Every request first runs `checkSlot`, which the route
 * gives, and a refusal answers as `readFailureResponse` maps it, with no file
 * read: 404 `not_found` for a slot the share does not show, such as a card
 * share's later slots, and 502 `card_mismatch` for a pin the slot serves
 * as another card or frame.
 * Some of the four without the others, or a revision that
 * is not a whole number from 1, is 400 `request_invalid` (`pinInvalidResponse`). The route's
 * defaults are the component export's (a CSV bundle), and the request names
 * both explicitly, so the file is the one the browser asked for. dfo-apis
 * refuses a format or bundle it cannot write (JSON as a bundle, or an
 * unknown format) with 400, and any refusal answers as `readFailureResponse`
 * maps it. `bundle` takes the values dfo-apis reads as a boolean
 * (`1`, `true`, `yes`, `on` and their opposites, in any case) and goes on as
 * `true` or `false`; any other value is 400 `request_invalid`. With `name`,
 * the file is served as an attachment named `name`
 * with the format's extension, or `.zip` for a bundle, so a Library page's
 * link saves every format under its CSV's name; a `name` outside
 * lower-case letters, digits and hyphens is 400 `request_invalid`. The file
 * streams through as dfo-apis sends it, since a bundle can hold 250,000 rows:
 * `EXPORT_DEADLINE_MS` covers the pin check, whose reads, the share's
 * included, run under the signal on the `shares` it is given, and the wait
 * for dfo-apis' headers, and then bounds each wait for the body's next chunk
 * (`timeBounded`), so a body that stalls errors and its read is aborted. A
 * body that keeps coming streams for up to `STREAM_CEILING_MS`, ten
 * minutes from its first read, and then errors and its read is aborted. With `whole`,
 * the deadline covers the whole file, read before it is served, and one cut
 * off answers an error. A share id outside dfo-apis' form (`SHARE_ID`) is
 * 404 `not_found` with no read. `onAccepted` runs once the request passes
 * these checks, as the file's reads start, so a caller starts a read of its
 * own beside them and none for a refused request. Two routes serve through `whole`:
 * /library/<slug>/data.csv, since its file may be cached publicly, and
 * /s/<id>/data.csv (`shareCsvAlias`), whose file a reader saves as the
 * share's data.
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

    const bundle = BUNDLE_VALUES.get((query.get('bundle') ?? 'true').toLowerCase());

    if (bundle === undefined) {
        return requestInvalidProblem('Give bundle as true or false.', undefined, NO_STORE);
    }

    const format = query.get('format') ?? 'csv';
    // A streamed file's deadline is a timer cleared once its headers arrive,
    // and its controller stops the body's read once the body stalls.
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
        // The headers are in hand, or the read failed: the body streams on,
        // bounded by `timeBounded`.
        if (timer) {
            clearTimeout(timer);
        }
    }
};

type BlockedCard = { id: string; reason: 'unknown_component' | 'unsupported_frame' };

const isRefreshableFrame = (frame: FrameRef | null): boolean =>
    frame !== null && (frame.spec_id.startsWith('spec_') || frame.spec_id.startsWith('ops_'));

/**
 * The problem document that says why `body`, a live share about to be made,
 * cannot be live, or null when it can. Run before the create, so a share
 * whose cards fail is never made. The share holds at most
 * `LIVE_SHARE_MAX_DATA_CARDS` cards (400 `live_too_many_cards`, with `limit`
 * and `count`), and every card's revision is one dfo-apis reads publicly
 * and stands on a dataset or derived frame, which a slot can follow to
 * newer data (400 `live_cards_blocked`, naming the payload widget of each
 * card that fails). A read that fails for want of an answer is 502
 * `transient_unavailable`.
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
    // Each slot's card, by the payload widget that the slot draws.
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
            // A 404 is dfo-apis saying the ref names no component of its own.
            // Any other refusal says nothing about the card, so the check
            // fails as transient.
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
