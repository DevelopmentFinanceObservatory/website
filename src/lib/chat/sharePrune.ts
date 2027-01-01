import { asRecord } from '../asRecord.ts';
import { savedCanvasWidgetsOf } from './canvas.ts';
import type { SavedConversation } from './history.ts';
import { sharedTitle } from './sessionTitle.ts';
import { canvasStateOf, widgetsOf } from './storedCanvas.ts';

// 'search' shares live in lib/search/searchShare.ts and have no conversation.
export type ShareKind = 'conversation' | 'canvas' | 'card' | 'search';

// No other field is stored, so a request cannot add fields to a share. Keyed by the type, so a new
// field fails to compile until it is listed here.
const SAVED_FIELDS: Record<keyof SavedConversation, boolean> = {
    id: true,
    sessionId: true,
    componentRefs: true,
    title: true,
    sessionTitle: true,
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
    mine: true,
    theme: true,
    views: true,
    ratios: true,
    pitches: true,
    shownRows: true,
    textCards: true,
    titles: true,
    notes: true,
    // Each names another of the conversation's links.
    shareMarks: false,
    withheld: true,
    saveWriter: false,
    saveSeq: false,
    sessionSave: false,
};

const savedFields = (saved: SavedConversation): SavedConversation => ({
    ...(Object.fromEntries(
        Object.entries(saved).filter(
            ([key]) => SAVED_FIELDS[key as keyof SavedConversation] === true,
        ),
    ) as SavedConversation),
    ...(saved.sessionTitle && { sessionTitle: sharedTitle(saved.sessionTitle) }),
});

const pick = <T>(record: Record<string, T> | undefined, ids: ReadonlySet<string>) =>
    Object.fromEntries(Object.entries(record ?? {}).filter(([id]) => ids.has(id)));

const listOf = <T>(value: T[] | undefined): T[] => (Array.isArray(value) ? value : []);

const listsOf = <T>(values: T[][]): T[][] => values.filter((value) => Array.isArray(value));

/**
 * Nothing of another card stays: no values, no per-card record, and no list that names one. The
 * cards are kept as objects and not by id, so a hidden card under the id of a shown one goes too.
 * They become local, so the canvas shows them all.
 */
const onlyCards = (
    saved: SavedConversation,
    cards: readonly { id: string }[],
): SavedConversation => {
    const { order, pads, mine } = saved;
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
        shareMarks: undefined,
        withheld: undefined,
        widgets,
        textCards: listOf(saved.textCards).filter((card) => kept.has(card)),
        canvas: null,
        localIds: widgets.map(({ id }) => id),
        owedRemovals: [],
        pinnedIds: listOf(saved.pinnedIds).filter((id) => ids.has(id)),
        removedIds: [],
        graceIds: [],
        graceTurn: 0,
        layout: pick(saved.layout, ids),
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
        ...(mine && { mine: pick(mine, ids) }),
        titles: pick(saved.titles, ids),
        notes: pick(saved.notes, ids),
        views: pick(saved.views, ids),
        ratios: pick(saved.ratios, ids),
        pitches: pick(saved.pitches, ids),
        shownRows: pick(saved.shownRows, ids),
    };
};

// A request's body is checked for a list of widgets and no more, so its canvas is read as a stored
// payload's is.
const canvasCardsOf = (saved: SavedConversation) =>
    savedCanvasWidgetsOf(
        canvasStateOf(saved, widgetsOf(saved) as unknown as SavedConversation['widgets']),
    );

export const CANVAS_EMPTY_CODE = 'canvas_empty';

export const isEmptyCanvasShare = (saved: SavedConversation, kind: ShareKind): boolean =>
    kind === 'canvas' && canvasCardsOf(saved).length === 0;

/**
 * A canvas or card share has nothing of a card the owner took off. No kind includes the owner's
 * `sessionId`: it is the harness conversation id, so a viewer who read it could send turns under
 * the owner's conversation.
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

    const shown = canvasCardsOf(saved);

    if (kind === 'canvas') {
        return onlyCards(stored, shown);
    }

    // The card on the canvas before one under its id that is off it.
    const card = [...shown, ...saved.widgets, ...listOf(saved.textCards)].find(
        (held) => asRecord(held)?.id === cardId,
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

// The payload is unchecked JSON. A card share's page draws one card from a slot, beside the cards
// stored with their values.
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
 * A canvas or card share gives the cards its page draws and nothing of another, whatever its
 * payload holds. One whose payload lists no card, as the SDK makes them, keeps its slots, since its
 * author put every one there. `shareMarks` go from all, since they name the owner's other links.
 */
export const shareForViewer = <Share extends StoredShare>(stored: Share): Share => {
    const { shareMarks, ...unmarked } = asRecord(stored.payload) ?? {};
    const share = shareMarks === undefined ? stored : { ...stored, payload: unmarked };
    const payload = asRecord(share.payload);

    if (
        (share.kind !== 'canvas' && share.kind !== 'card') ||
        !payload ||
        !(holdsCards(payload.widgets) || holdsCards(payload.textCards))
    ) {
        return share;
    }

    const shown = viewerPayload(share.kind, payload);
    const slotted = new Set(
        widgetsOf(shown).flatMap(({ slot }) => (typeof slot === 'number' ? [slot + 1] : [])),
    );
    // The page draws every filled slot of a payload with no well-formed widget.
    const slots = widgetsOf(payload).length
        ? share.slots.map((slot) =>
              slot.card === null || slotted.has(slot.slot) ? slot : { ...slot, card: null },
          )
        : share.slots;

    return { ...share, payload: shown, slots };
};
