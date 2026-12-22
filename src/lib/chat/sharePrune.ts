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
 * `saved` with `cards`, members of its `widgets` and `textCards`, and nothing
 * of another card: no values, no per-card record, and no list that names one.
 * The cards are kept by themselves and not by id, so a hidden card under the
 * id of a shown one goes too. What a card records of the ones it replaced
 * (`replaced`, `before`) feeds the note under a reply, which only a transcript
 * has. The cards are local, as a fork's are (`forkedCanvas`), so the canvas
 * shows them all, in the order `saved` holds them, whichever rule chose them
 * there. A canvas or card share is cut here when it is stored and when it is
 * read.
 */
const onlyCards = (
    saved: SavedConversation,
    cards: readonly { id: string }[],
): SavedConversation => {
    const { order, pads } = saved;
    const kept = new Set<unknown>(cards);
    const ids = new Set(cards.map(({ id }) => id));
    const widgets = saved.widgets
        .filter((widget) => kept.has(widget))
        .map((widget) =>
            widget.replaced || widget.before
                ? { ...widget, replaced: undefined, before: undefined }
                : widget,
        );

    return {
        ...saved,
        sessionId: null,
        componentRefs: [],
        messages: [],
        activity: [],
        // The marks name the conversation's own share links.
        shareMarks: undefined,
        widgets,
        textCards: (saved.textCards ?? []).filter((card) => kept.has(card)),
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
    const stored = savedFields(saved);

    if (kind === 'conversation') {
        return { ...stored, sessionId: null, componentRefs: [] };
    }

    const shown = savedCanvasWidgetsOf(saved);

    if (kind === 'canvas') {
        return onlyCards(stored, shown);
    }

    // The card on the canvas before one under its id that is off it.
    const card = [...shown, ...saved.widgets, ...(saved.textCards ?? [])].find(
        ({ id }) => id === cardId,
    );
    const alone = onlyCards(stored, card ? [card] : []);

    return {
        ...alone,
        widgets: alone.widgets.map((widget) => ({ ...widget, turn: 1 })),
        turnCount: 1,
    };
};

const isSlotted = (card: { kind: string }): boolean =>
    card.kind !== 'text' && 'slot' in card && Number.isSafeInteger(card.slot);

// A stored payload with the cards the share's page draws. Its fields are
// unchecked JSON, so the canvas reads them as the page does (`canvasStateOf`).
// A card share's page draws one card from a slot, the first its canvas shows,
// beside the cards stored with their values (`readRecordView`).
const viewerPayload = (kind: string, payload: Record<string, unknown>): SavedConversation => {
    const widgets = widgetsOf(payload).map((widget) =>
        typeof widget.turn === 'number' ? widget : { ...widget, turn: 0 },
    ) as unknown as SavedConversation['widgets'];
    const state = canvasStateOf(payload, widgets);
    const shown = savedCanvasWidgetsOf(state);

    return onlyCards(
        { ...payload, ...state } as unknown as SavedConversation,
        kind === 'card' ? shown.filter((card, at) => at === 0 || !isSlotted(card)) : shown,
    );
};

type StoredShare = {
    kind: string;
    payload: unknown;
    slots: readonly { slot: number; card: unknown }[];
};

const holdsCards = (list: unknown): boolean => Array.isArray(list) && list.length > 0;

/**
 * A stored share as a viewer receives it. A canvas or card share gives the
 * cards its page draws and nothing of another, whatever its payload holds, and
 * a slot that draws none of them reads as empty. A payload that lists no card
 * stays as it is, as an SDK share's does, whose page draws one card per filled
 * slot, or the first alone for a card share. A conversation share, whose
 * transcript shows every card, and a search share pass through. A share the
 * cut leaves whole comes back as the object it was given.
 */
export const shareForViewer = <Share extends StoredShare>(share: Share): Share => {
    if (share.kind !== 'canvas' && share.kind !== 'card') {
        return share;
    }

    const payload = asRecord(share.payload);
    const listed = widgetsOf(payload);
    const first = share.slots.find(({ card }) => card !== null);
    const shown =
        payload && (holdsCards(payload.widgets) || holdsCards(payload.textCards))
            ? viewerPayload(share.kind, payload)
            : null;
    const slotted = new Set(
        widgetsOf(shown).flatMap(({ slot }) => (typeof slot === 'number' ? [slot + 1] : [])),
    );
    // The page draws the slots themselves when a payload holds no card
    // (`slotWidgets`), so a removed card's slot must not be left filled.
    const drawn = (slot: Share['slots'][number]): boolean =>
        listed.length ? slotted.has(slot.slot) : share.kind === 'canvas' || slot === first;
    const emptied = share.slots.some((slot) => slot.card !== null && !drawn(slot));

    if (!shown && !emptied) {
        return share;
    }

    return {
        ...share,
        ...(shown && { payload: shown }),
        slots: share.slots.map((slot) =>
            slot.card === null || drawn(slot) ? slot : { ...slot, card: null },
        ),
    };
};
