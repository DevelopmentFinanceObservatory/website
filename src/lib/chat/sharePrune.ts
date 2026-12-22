import { asRecord } from '../asRecord.ts';
import { savedCanvasWidgetsOf } from './canvas.ts';
import type { SavedConversation } from './history';
import { canvasStateOf, widgetsOf } from './storedCanvas.ts';

// 'search' shares live in lib/search/searchShare.ts — same table, no conversation.
export type ShareKind = 'conversation' | 'canvas' | 'card' | 'search';

// Every field of a saved conversation, and whether a share stores it. A share
// stores the fields marked true and no other, so a request cannot carry extra
// fields into the table. Keyed by the type, so a new field fails to compile
// until it is listed here. The owner page's save order (`saveWriter`,
// `saveSeq`) stays out of a share.
const SAVED_FIELDS: Record<keyof SavedConversation, boolean> = {
    id: true,
    sessionId: true,
    componentRefs: true,
    title: true,
    updatedAt: true,
    messages: true,
    widgets: true,
    activity: true,
    turnCount: true,
    canvas: true,
    localIds: true,
    owedRemovals: true,
    pinnedIds: true,
    removedIds: true,
    graceIds: true,
    graceTurn: true,
    layout: true,
    order: true,
    pads: true,
    theme: true,
    views: true,
    ratios: true,
    pitches: true,
    shownRows: true,
    textCards: true,
    titles: true,
    notes: true,
    shareMarks: true,
    saveWriter: false,
    saveSeq: false,
};

const savedFields = (saved: SavedConversation): SavedConversation =>
    Object.fromEntries(
        Object.entries(saved).filter(
            ([key]) => SAVED_FIELDS[key as keyof SavedConversation] === true,
        ),
    ) as SavedConversation;

// `record` with the entries of the cards `ids` alone.
const pick = <T>(record: Record<string, T> | undefined, ids: ReadonlySet<string>) =>
    Object.fromEntries(Object.entries(record ?? {}).filter(([id]) => ids.has(id)));

// The members of `values` that are lists.
const listsOf = <T>(values: T[][]): T[][] => values.filter((value) => Array.isArray(value));

/**
 * `saved` with the cards `ids` and nothing of another card: no values, no
 * per-card record, and no list that names one. The cards are local, as a
 * fork's are (`forkedCanvas`), so the canvas shows them all, in the order
 * `saved` holds them, whichever rule chose them there.
 */
const onlyCards = (saved: SavedConversation, ids: ReadonlySet<string>): SavedConversation => {
    const { order, pads } = saved;
    const widgets = saved.widgets
        .filter(({ id }) => ids.has(id))
        .map((widget) => (widget.replaced ? { ...widget, replaced: undefined } : widget));

    return {
        ...saved,
        // The marks name the conversation's own share links.
        shareMarks: undefined,
        widgets,
        textCards: (saved.textCards ?? []).filter(({ id }) => ids.has(id)),
        canvas: null,
        localIds: widgets.map(({ id }) => id),
        owedRemovals: [],
        pinnedIds: (saved.pinnedIds ?? []).filter((id) => ids.has(id)),
        removedIds: [],
        graceIds: [],
        graceTurn: 0,
        layout: pick(saved.layout, ids),
        // The request's body is read with no check of its rows.
        ...(order && {
            order: Array.isArray(order)
                ? listsOf(order)
                      .map((row) =>
                          listsOf(row)
                              .map((cell) => cell.filter((id) => ids.has(id)))
                              .filter((cell) => cell.length > 0),
                      )
                      .filter((row) => row.length > 0)
                : undefined,
        }),
        ...(pads && { pads: pick(pads, ids) }),
        titles: pick(saved.titles, ids),
        notes: pick(saved.notes, ids),
        views: pick(saved.views, ids),
        ratios: pick(saved.ratios, ids),
        pitches: pick(saved.pitches, ids),
        shownRows: pick(saved.shownRows, ids),
    };
};

/**
 * The part of a conversation a share of `kind` exposes. A canvas share holds
 * the cards its canvas shows (`savedCanvasWidgetsOf`) and a card share its one
 * card, with nothing of a card the owner took off (`onlyCards`). A
 * conversation share holds every card, since its transcript shows them. No
 * kind carries the owner's `sessionId`: it is the harness conversation id, so
 * a viewer who read it could send turns under the owner's conversation. A
 * viewer's "Continue this session" forks with `sessionId: null` and replays
 * the transcript.
 */
export const pruneForShare = (
    saved: SavedConversation,
    kind: ShareKind,
    cardId?: string,
): SavedConversation => {
    const base: SavedConversation = {
        ...savedFields(saved),
        sessionId: null,
        componentRefs: [],
    };

    if (kind === 'conversation') {
        return base;
    }

    const solo = { ...base, messages: [], activity: [] };

    if (kind === 'canvas') {
        return onlyCards(solo, new Set(savedCanvasWidgetsOf(saved).map(({ id }) => id)));
    }

    const card = onlyCards(solo, new Set(cardId ? [cardId] : []));

    return {
        ...card,
        widgets: card.widgets.map((widget) => ({ ...widget, turn: 1 })),
        turnCount: 1,
    };
};

// A stored payload with the cards its canvas shows and nothing of another
// card. Its fields are unchecked JSON, so the canvas reads them as the share's
// page does (`canvasStateOf`). The cards are kept by themselves and not by id,
// so a hidden card under the id of a shown one stays hidden.
const shownPayload = (payload: Record<string, unknown>): Record<string, unknown> => {
    const cards = widgetsOf(payload).map((widget) => {
        const { id, kind, turn } = widget;

        return { id, kind, turn: typeof turn === 'number' ? turn : 0, widget };
    });
    const state = canvasStateOf(payload, cards);
    const shown = new Set<unknown>(savedCanvasWidgetsOf(state));
    const saved = {
        ...payload,
        ...state,
        sessionId: null,
        componentRefs: [],
        messages: [],
        activity: [],
        widgets: cards.filter((card) => shown.has(card)).map(({ widget }) => widget),
        textCards: state.textCards?.filter((card) => shown.has(card)),
    } as unknown as SavedConversation;

    return onlyCards(
        saved,
        new Set([...saved.widgets, ...(saved.textCards ?? [])].map(({ id }) => id)),
    );
};

type StoredShare = {
    kind: string;
    payload: unknown;
    slots: readonly { slot: number; card: unknown }[];
};

/**
 * A stored share as a viewer receives it. A canvas or card share gives the
 * cards its canvas shows and nothing of a card its owner took off, whatever
 * its payload holds, and a slot that draws no shown card reads as empty. A
 * payload that lists no cards of its own, as an SDK share's, a conversation
 * share, whose transcript shows every card, and a search share pass through.
 */
export const shareForViewer = <Share extends StoredShare>(share: Share): Share => {
    const payload = asRecord(share.payload);

    if (
        (share.kind !== 'canvas' && share.kind !== 'card') ||
        !payload ||
        !(widgetsOf(payload).length || canvasStateOf(payload, []).textCards?.length)
    ) {
        return share;
    }

    const shown = shownPayload(payload);
    const slotted = new Set(
        widgetsOf(shown).flatMap(({ slot }) => (typeof slot === 'number' ? [slot + 1] : [])),
    );

    return {
        ...share,
        payload: shown,
        // The page draws one card per filled slot when a payload holds none
        // (`slotWidgets`), so a slot left filled would draw a removed card.
        slots: widgetsOf(payload).length
            ? share.slots.map((slot) =>
                  slot.card === null || slotted.has(slot.slot) ? slot : { ...slot, card: null },
              )
            : share.slots,
    };
};
