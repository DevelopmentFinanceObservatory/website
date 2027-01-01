import { asRecord } from '../asRecord.ts';
import { COMPONENT_ID as V2_COMPONENT_ID } from '../components/paths.ts';
import { savedCanvasWidgetsOf } from './canvas.ts';
import type { SavedConversation } from './history.ts';
import type { ShareMode, StudioShareKind, StudioShareRequest } from './shareMode.ts';
import { pruneForShare } from './sharePrune.ts';
import { type CardRef, type FrameRef, withoutExpiry } from './widgets.ts';

/**
 * A data card with a ref naming a component revision gets a slot. In the payload it has the 0-based
 * index `slot` (dfo-apis numbers slots from 1), and its numbers, title, source and description come
 * from that revision. An imported conversation share has no slots and keeps its cards as stored.
 *
 * No database, React, or path-alias dependency, so `node --test` imports it.
 */

/** `frame` is null when the stored card names none, and dfo-apis then reads it from the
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

export const slotOf = (widget: StoredWidget): ShareSlot | null => {
    if (widget.kind === 'text') {
        return null;
    }

    const ref = asRecord(widget.ref);

    if (
        !ref ||
        typeof ref.component_id !== 'string' ||
        !(COMPONENT_ID.test(ref.component_id) || V2_COMPONENT_ID.test(ref.component_id)) ||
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

const heldCard = (widget: StoredWidget, slot: number | undefined): Record<string, unknown> => ({
    kind: widget.kind,
    id: widget.id,
    turn: widget.turn,
    ...(widget.kind === 'chart'
        ? { chartType: widget.chartType, horizontal: widget.horizontal }
        : {}),
    slot,
});

const viewerCopy = <T extends Record<string, unknown>>(data: T): T => ({
    ...data,
    sessionId: null,
    componentRefs: [],
});

export type SlottedCanvas =
    | { slots: ShareSlot[]; widgets: unknown[] }
    // The ids of the shown data cards a live share cannot have.
    | { unslotted: string[] };

/** dfo-apis' `MAX_SHARE_CARDS`. */
export const SHARE_MAX_CARDS = 24;

/**
 * Two cards drawing the same revision get a slot each. A live share needs one for every shown data
 * card, because live share pages show none of the numbers stored with the share.
 */
export const slotCanvas = (
    saved: SavedConversation,
    mode: ShareMode,
    maxSlots = Number.POSITIVE_INFINITY,
): SlottedCanvas => {
    const slots: ShareSlot[] = [];
    const slotIndex = new Map<StoredWidget, number>();
    const unslotted: string[] = [];

    // The same widget objects as stored, so two cards that draw the same revision keep their own
    // slots.
    for (const widget of savedCanvasWidgetsOf(saved)) {
        if (widget.kind === 'text') {
            continue;
        }

        const slot = slotOf(widget as StoredWidget);

        // A live share over the cap is refused before it is made, so its slots are not cut here.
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

// A live card's title comes with its data, so its component page is headed by the card
// (`headedByCard`).
export const LIVE_CARD_TITLE = 'Live card';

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

export type StudioShareBody = {
    kind: StudioShareKind;
    latest: boolean;
    title: string;
    cards: CardRef[];
    payload: Record<string, unknown>;
};

/**
 * A card share whose card has no ref has no slot, which dfo-apis refuses, since a card share takes
 * exactly one card.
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
