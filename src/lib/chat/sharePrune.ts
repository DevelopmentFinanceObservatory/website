import type { SavedConversation } from './history.ts';
import { sharedTitle } from './sessionTitle.ts';

// 'search' shares live in lib/search/searchShare.ts — same table, no conversation.
export type ShareKind = 'conversation' | 'canvas' | 'card' | 'search';

const pick = <T>(record: Record<string, T> | undefined, id: string): Record<string, T> =>
    record && id in record ? { [id]: record[id]! } : {};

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
    shareMarks: true,
    saveWriter: false,
    saveSeq: false,
};

const savedFields = (saved: SavedConversation): SavedConversation => ({
    ...(Object.fromEntries(
        Object.entries(saved).filter(
            ([key]) => SAVED_FIELDS[key as keyof SavedConversation] === true,
        ),
    ) as SavedConversation),
    ...(saved.sessionTitle && { sessionTitle: sharedTitle(saved.sessionTitle) }),
});

/**
 * The part of a conversation a share of `kind` exposes. No kind carries the
 * owner's `sessionId`: it is the harness conversation id, so a viewer who read
 * it could send turns under the owner's conversation. A viewer's "Continue
 * this session" forks with `sessionId: null` and replays the transcript.
 */
export const pruneForShare = (
    saved: SavedConversation,
    kind: ShareKind,
    cardId?: string,
): SavedConversation => {
    if (kind === 'conversation') {
        return { ...savedFields(saved), sessionId: null, componentRefs: [] };
    }

    const base: SavedConversation = {
        ...savedFields(saved),
        sessionId: null,
        componentRefs: [],
        messages: [],
        activity: [],
    };

    if (kind === 'canvas') {
        return base;
    }

    const widget = saved.widgets.find((other) => other.id === cardId);
    const textCard = (saved.textCards ?? []).find((other) => other.id === cardId);

    return {
        ...base,
        widgets: widget ? [{ ...widget, turn: 1 }] : [],
        textCards: textCard ? [textCard] : [],
        // The one card shows by the legacy rule, as the pinned card of its
        // only turn, since no manifest or inherited set names it.
        canvas: null,
        localIds: [],
        owedRemovals: [],
        pinnedIds: widget ? [widget.id] : [],
        removedIds: [],
        graceIds: [],
        graceTurn: 0,
        layout: cardId ? pick(saved.layout, cardId) : {},
        ...(saved.order && {
            order: cardId && saved.order.flat(2).includes(cardId) ? [[[cardId]]] : [],
        }),
        ...(saved.pads && { pads: cardId ? pick(saved.pads, cardId) : {} }),
        ...(saved.mine && { mine: cardId ? pick(saved.mine, cardId) : {} }),
        titles: cardId ? pick(saved.titles, cardId) : {},
        notes: cardId ? pick(saved.notes, cardId) : {},
        views: cardId ? pick(saved.views, cardId) : {},
        ratios: cardId ? pick(saved.ratios, cardId) : {},
        pitches: cardId ? pick(saved.pitches, cardId) : {},
        shownRows: cardId ? pick(saved.shownRows, cardId) : {},
        turnCount: 1,
    };
};

/**
 * A stored share as a viewer receives it. `pruneForShare` drops the owner's
 * `sessionId` on write, but a server on the previous release can still store
 * one while a deploy switches image, so every read clears it again. A search
 * share's data is `{ query }`, not a conversation, and passes through.
 */
export const shareForViewer = <Row extends { kind: string; data: unknown }>(row: Row): Row =>
    row.kind === 'search'
        ? row
        : {
              ...row,
              data: { ...(row.data as SavedConversation), sessionId: null, componentRefs: [] },
          };
