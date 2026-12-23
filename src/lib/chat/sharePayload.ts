import { asRecord } from '../asRecord.ts';
import { COMPONENT_ID as V2_COMPONENT_ID, componentPagesEnabled } from '../components/paths.ts';
import { savedCanvasWidgetsOf } from './canvas.ts';
import type { SavedConversation } from './history.ts';
import type { ShareMode, StudioShareKind, StudioShareRequest } from './shareMode.ts';
import { pruneForShare } from './sharePrune.ts';
import { type CardRef, type FrameRef, withoutExpiry } from './widgets.ts';

/**
 * What a Studio share holds in dfo-apis: its slots, the data cards dfo-apis
 * draws, and the website-owned payload that renders the rest. A new share
 * (`studioShareBody`) and the export of a stored canvas or card share
 * (db/share-export.ts) both place cards through `slotCanvas`, so a newly
 * made share and one imported from the website's table read back alike. A
 * new conversation share is slotted too, while the export keeps a stored
 * conversation share's cards as stored.
 *
 * A data card with a ref naming a component revision in dfo-apis' form gets
 * a slot. In the payload's `widgets` it is held: it keeps `kind`, `id`,
 * `turn`, and for a chart `chartType` and `horizontal`, and gains `slot`, the
 * 0-based index of its slot (dfo-apis numbers slots from 1). Its numbers,
 * title, source and description come from the slot's component revision.
 *
 * No database, React, or path-alias dependency, so `node --test` imports it.
 */

/** One data card of a share as dfo-apis holds it. `frame` is null when the
 *  stored card names none in dfo-apis' form; dfo-apis reads it from the
 *  component revision. */
export type ShareSlot = CardRef & { frame: FrameRef | null };

type StoredWidget = SavedConversation['widgets'][number];

const COMPONENT_ID = /^cmp_[A-Za-z0-9_-]{1,64}$/;
const FRAME_SPEC_ID = /^(spec|ops)_[A-Za-z0-9_-]+$/;

const frameOf = (value: unknown): FrameRef | null => {
    const frame = asRecord(value);

    return typeof frame?.['spec_id'] === 'string' &&
        FRAME_SPEC_ID.test(frame['spec_id']) &&
        typeof frame['content_version'] === 'string' &&
        frame['content_version'] !== ''
        ? { spec_id: frame['spec_id'], content_version: frame['content_version'] }
        : null;
};

/** The slot of a data card whose `ref` names a component revision in
 *  dfo-apis' form, or null for a text card and a card with no such ref. */
export const slotOf = (widget: StoredWidget): ShareSlot | null => {
    if (widget.kind === 'text') {
        return null;
    }

    const ref = asRecord(widget.ref);

    if (
        !ref ||
        typeof ref.component_id !== 'string' ||
        !(
            COMPONENT_ID.test(ref.component_id) ||
            (componentPagesEnabled() && V2_COMPONENT_ID.test(ref.component_id))
        ) ||
        !Number.isSafeInteger(ref.revision) ||
        (ref.revision as number) < 1
    ) {
        return null;
    }

    return {
        component_id: ref.component_id,
        revision: ref.revision as number,
        frame: frameOf(widget.frame),
    };
};

// A data card in the payload with none of what it showed: where it sits,
// what shape it takes, and the index of the slot that draws it, if any.
const heldCard = (widget: StoredWidget, slot: number | undefined): Record<string, unknown> => ({
    kind: widget.kind,
    id: widget.id,
    turn: widget.turn,
    ...(widget.kind === 'chart'
        ? { chartType: widget.chartType, horizontal: widget.horizontal }
        : {}),
    slot,
});

/** A stored copy as a viewer reads it: no owner's harness session and no
 *  inherited refs (`pruneForShare`). */
export const viewerCopy = <T extends Record<string, unknown>>(data: T): T => ({
    ...data,
    sessionId: null,
    componentRefs: [],
});

export type SlottedCanvas =
    | { slots: ShareSlot[]; widgets: unknown[] }
    // The ids of the shown data cards a live share cannot hold.
    | { unslotted: string[] };

/** The most cards dfo-apis takes on a share (`MAX_SHARE_CARDS`). */
export const SHARE_MAX_CARDS = 24;

/**
 * The slots of a Studio share and its payload widgets. The data cards the
 * canvas shows (`savedCanvasWidgetsOf`) get a slot each, in that order, when
 * they have a ref. Two cards drawing the same revision get one each. A live
 * share needs a slot for every shown data card, and holds every data card,
 * because live share pages show none of the numbers stored with the share. A
 * snapshot slots its first `maxSlots` shown cards with a ref, and keeps the
 * rest and a card with no ref as stored, without a warning that their version
 * is not kept (`withoutExpiry`), with the cards that only a
 * conversation share's transcript shows.
 */
export const slotCanvas = (
    saved: SavedConversation,
    mode: ShareMode,
    maxSlots = Number.POSITIVE_INFINITY,
): SlottedCanvas => {
    const slots: ShareSlot[] = [];
    const slotIndex = new Map<StoredWidget, number>();
    const unslotted: string[] = [];

    // savedCanvasWidgetsOf hands back the stored widget objects, so each slot is
    // tied to its own widget even when two cards draw the same revision.
    for (const widget of savedCanvasWidgetsOf(saved)) {
        if (widget.kind === 'text') {
            continue;
        }

        const slot = slotOf(widget as StoredWidget);

        // A live share keeps a slot for every card: one over the cap is
        // refused before it is made (`liveCardsRefusal`).
        if (slot && (mode === 'live' || slots.length < maxSlots)) {
            slotIndex.set(widget as StoredWidget, slots.length);
            slots.push(slot);
        } else if (!slot) {
            unslotted.push(widget.id);
        }
    }

    if (mode === 'live' && unslotted.length) {
        return { unslotted };
    }

    const widgets = saved.widgets.map((widget) => {
        const slot = slotIndex.get(widget);
        const held = slot !== undefined || (mode === 'live' && widget.kind !== 'text');

        return held ? heldCard(widget, slot) : withoutExpiry(widget);
    });

    return { slots, widgets };
};

// The title a live card share gets when its sharer set none. The page title
// and the embed's title come from the share, and a live card's own title is
// withheld from the page with its data, so it stays out of them too.
export const LIVE_CARD_TITLE = 'Live card';

/** The title of a Studio share: a card share's own title, else the
 *  conversation's. `data` is the pruned copy (`pruneForShare`). */
const studioShareTitle = (
    data: SavedConversation,
    {
        kind,
        mode,
        cardId,
        savedTitle,
    }: { kind: StudioShareKind; mode: ShareMode; cardId?: string; savedTitle: string },
): string => {
    const storedTitle = () =>
        data.widgets
            .map((widget) => (widget.kind === 'key_number' ? widget.label : widget.title))
            .find(Boolean) ?? data.textCards?.[0]?.title;
    const cardTitle =
        cardId && (data.titles?.[cardId] ?? (mode === 'live' ? LIVE_CARD_TITLE : storedTitle()));

    return (kind === 'card' && cardTitle) || savedTitle;
};

/** The create body of `POST /api/presentation/shares` for a Studio share. */
export type StudioShareBody = {
    kind: StudioShareKind;
    latest: boolean;
    title: string;
    cards: CardRef[];
    payload: Record<string, unknown>;
};

/**
 * What `POST /api/share` sends dfo-apis for a Studio share of `kind`, or
 * the ids of the data cards that keep it from being live. Every kind places
 * its cards through `slotCanvas`; a conversation share, always a snapshot,
 * also keeps its messages and activity in the payload. A snapshot slots at
 * most `maxSlots` cards, the most dfo-apis takes by default. A card share
 * whose card has no ref has no slot, which dfo-apis refuses (a card share
 * takes exactly one card).
 */
export const studioShareBody = ({
    saved,
    kind,
    mode,
    cardId,
    maxSlots = SHARE_MAX_CARDS,
}: StudioShareRequest & { maxSlots?: number }): StudioShareBody | { unslotted: string[] } => {
    const data = pruneForShare(saved, kind, cardId);
    const title = studioShareTitle(data, { kind, mode, cardId, savedTitle: saved.title });
    const latest = mode === 'live';

    const slotted = slotCanvas(data, mode, maxSlots);

    if ('unslotted' in slotted) {
        return slotted;
    }

    return {
        kind,
        latest,
        title,
        cards: slotted.slots.map(({ component_id, revision }) => ({ component_id, revision })),
        payload: { ...viewerCopy(data), widgets: slotted.widgets },
    };
};
