'use client';

import { useEffect, useEffectEvent, useRef, useState } from 'react';

import { globalFetch } from '@/lib/apis/call';
import type { SlotPin } from '@/lib/chat/apisShares';
import type { Widget } from '@/lib/chat/widgets';
import type { PinPolicy, ServedCard } from '@/lib/share/servedCard';
import {
    cardsToFill,
    LIVE_CLIENT_CODES,
    type LiveCanvas,
    type LiveCardOutcome,
    type LiveCardState,
    type LiveDeps,
    refreshLiveCards,
    servedOfFill,
    widgetFromLiveCard,
} from '@/lib/studio/liveCards';

const LOADING: LiveCardState = { status: 'loading' };
const ON_PAGE: LiveCardState = { status: 'ready', outcome: 'page' };
const UNREADABLE: LiveCardState = { status: 'error', code: LIVE_CLIENT_CODES.unreadable };
const LOST: LiveCardState = { status: 'error', code: LIVE_CLIENT_CODES.lost };
const NONE_SERVED: Record<string, ServedCard> = {};

export const browserLiveDeps: LiveDeps = {
    fetch: globalFetch,
};

type Settled = { state: LiveCardOutcome; widget?: Widget };

const settledOf = (held: Widget | undefined, outcome: LiveCardOutcome): Settled => {
    if (outcome.status !== 'ready' || outcome.outcome === 'page') {
        return { state: outcome };
    }

    const widget = held && widgetFromLiveCard(held, outcome.card);

    return widget
        ? { state: outcome, widget }
        : { state: { status: 'error', code: LIVE_CLIENT_CODES.unreadable } };
};

/**
 * The data cards of a share filled in the browser: every data card of a live share its page did not
 * draw (`drawn`), and the cards of a snapshot its page could not draw (`undrawn`). A live card the
 * page found unreadable (`unreadable`) or moved on (`lost`) is failed from the start and not asked
 * for. Each card is asked for with the slot and pin the share names, and drawn as soon as its
 * answer arrives.
 *
 * Returns the widgets to render and the canvas's state for the card components. `retry` asks for
 * one failed card again. `served` names the card each drawn card was drawn from, which a fill's
 * answer replaces, so a card's download names what it shows. With nothing to fill it returns
 * `widgets` itself and makes no request.
 */
export const useLiveCards = (
    share:
        | {
              id: string;
              live?: boolean;
              undrawn?: string[];
              pins?: Record<string, SlotPin>;
              pinPolicy?: PinPolicy;
              drawn?: string[];
              unreadable?: string[];
              lost?: string[];
              slots?: Record<string, number>;
              served?: Record<string, ServedCard>;
              createdAt?: string;
          }
        | undefined,
    widgets: Widget[],
): { widgets: Widget[]; live: LiveCanvas | undefined } => {
    const fill = cardsToFill(share, widgets);
    const shareId = fill?.shareId ?? null;
    const cardIds = fill?.cardIds ?? [];
    const drawnIds = fill?.drawnIds ?? [];
    const unreadableIds = fill?.unreadableIds ?? [];
    const lostIds = fill?.lostIds ?? [];
    const slots = share?.slots;
    const pins = share?.pins;
    // A snapshot's pins are its record's, which the route checks with no policy.
    const pinPolicy = fill?.snapshot === false ? (share?.pinPolicy ?? 'follow') : null;
    const [settled, setSettled] = useState<Record<string, Settled>>({});
    // The array's identity changes on every render, so the effect follows which cards it names.
    const cardKey = JSON.stringify(cardIds);
    const signalRef = useRef<AbortSignal | null>(null);

    const settle = useEffectEvent((cardId: string, outcome: LiveCardOutcome) => {
        const held = widgets.find((widget) => widget.id === cardId);

        setSettled((prev) => ({ ...prev, [cardId]: settledOf(held, outcome) }));
    });

    useEffect(() => {
        if (!shareId) {
            return;
        }

        const controller = new AbortController();

        signalRef.current = controller.signal;

        void refreshLiveCards(browserLiveDeps, {
            shareId,
            cardIds: JSON.parse(cardKey) as string[],
            slots,
            pins,
            pinPolicy,
            signal: controller.signal,
            onSettled: settle,
        });

        return () => controller.abort();
    }, [shareId, cardKey, slots, pins, pinPolicy]);

    if (!shareId) {
        return { widgets, live: undefined };
    }

    const retry = (cardId: string) => {
        const signal = signalRef.current;

        if (!signal || signal.aborted || settled[cardId]?.state.status !== 'error') {
            return;
        }

        const held = widgets.find((widget) => widget.id === cardId);

        setSettled((prev) =>
            Object.fromEntries(Object.entries(prev).filter(([id]) => id !== cardId)),
        );
        void refreshLiveCards(browserLiveDeps, {
            shareId,
            cardIds: [cardId],
            slots,
            pins,
            pinPolicy,
            signal,
            onSettled: (id, outcome) =>
                setSettled((prev) => ({ ...prev, [id]: settledOf(held, outcome) })),
        });
    };

    const filled = Object.entries(settled).flatMap(([cardId, { state, widget }]) => {
        const reference =
            widget &&
            servedOfFill({ id: shareId, live: !fill?.snapshot }, cardId, slots?.[cardId], state);

        return reference ? [[cardId, reference] as const] : [];
    });

    return {
        widgets: widgets.map((widget) => settled[widget.id]?.widget ?? widget),
        live: {
            shareId,
            snapshot: fill?.snapshot ?? false,
            createdAt: share?.createdAt,
            states: Object.fromEntries([
                ...drawnIds.map((cardId) => [cardId, ON_PAGE]),
                ...unreadableIds.map((cardId) => [cardId, UNREADABLE]),
                ...lostIds.map((cardId) => [cardId, LOST]),
                ...cardIds.map((cardId) => [cardId, settled[cardId]?.state ?? LOADING]),
            ]),
            served: { ...(share?.served ?? NONE_SERVED), ...Object.fromEntries(filled) },
            retry,
        },
    };
};
