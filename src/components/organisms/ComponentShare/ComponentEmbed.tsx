import type { ReactNode } from 'react';

import EmbedView, { type EmbedParts } from '@/components/organisms/EmbedView/EmbedView';
import { SPAN_DEFAULT } from '@/components/organisms/Studio/canvas/layout';
import type { Widget } from '@/lib/chat/widgets';
import { type Component, componentRecordOf } from '@/lib/components/client';
import { boardOf } from '@/lib/components/pageBoard';
import { servedCardOf } from '@/lib/share/servedCard';
import type { SharedView } from '@/lib/studio/liveCards';

import {
    boardCardsOf,
    CardFiles,
    cardId,
    refusedLineOf,
    rowTable,
    titleOf,
    withWidgets,
} from './ComponentShare';

// An item the board has no form for, as its rows in a table or as its words.
const plainWidget = (item: Component, id: string): Widget | null => {
    const title = titleOf(item);

    if (item.rows.length > 0 && item.droppedRows === 0) {
        const { columns, cells } = rowTable(item.rows);

        return { kind: 'table', id, title, columns, rows: cells };
    }

    const body = [item.text, item.citeAs].filter(Boolean).join('\n\n');

    return title || body ? { kind: 'text', id, title, body } : null;
};

/**
 * What the embed of `component`, cited by `citeAs`, draws, as a share's view and the parts a share
 * has none of. A component that is no page is one card, and so is a page of one card with no
 * layout, as an old one-card share is. Any other page is its board as laid out, or its cards one
 * under another where it states no layout.
 */
export const componentEmbedOf = (
    component: Component,
    citeAs: string,
): { shared: SharedView; component: EmbedParts } => {
    const shown = withWidgets(component);
    const page = shown.kind === 'page';
    // A card that is no page is drawn under the id its place gives it, as a page's card is.
    const items = page
        ? shown.items
        : [{ ...shown, chart: shown.chart && { ...shown.chart, id: cardId(0) } }];
    const cards = boardCardsOf({ items, problems: shown.problems }, plainWidget)!;
    const board = boardOf(
        shown.layout ??
            cards.widgets.map(({ kind }) => ({
                place: 'new_line',
                width: SPAN_DEFAULT[kind].w,
            })),
        cards.widgets,
    );
    const { mode, slots } = componentRecordOf(component);
    const live = mode === 'live';
    const served: SharedView['served'] = {};
    const servedAt: SharedView['servedAt'] = {};
    const reasons: Record<string, string> = {};
    const files: Record<string, ReactNode> = {};

    for (const { slot, card } of slots) {
        const id = cardId(slot - 1);
        const item = items[slot - 1] as Component;
        const reference =
            card &&
            servedCardOf(
                {
                    shareId: component.id,
                    cardId: id,
                    slot,
                    mode,
                    shareRevision: component.revision,
                },
                { card, frame: card.frame, freshness: item.stale ? 'stale' : 'current' },
            );
        const reason = item.stale ? refusedLineOf(item) : null;

        if (reference) served[id] = reference;
        if (reason) reasons[id] = reason;
        if (item.since) servedAt[id] = item.since;
        files[id] = (
            <CardFiles
                component={item}
                share={component}
                slot={page ? slot : undefined}
                of={titleOf(item)}
            />
        );
    }

    const ids = cards.widgets.map(({ id }) => id);

    return {
        shared: {
            id: component.id,
            kind: ids.length === 1 && !shown.layout ? 'card' : 'canvas',
            saved: {
                id: component.id,
                sessionId: null,
                title: component.title ?? '',
                updatedAt: 0,
                messages: [],
                widgets: cards.widgets.map((widget) => ({ ...widget, turn: 1 })),
                turnCount: 1,
                pinnedIds: [],
                removedIds: [],
                // One card alone has no place, and no width that would make it a sparkline.
                ...(shown.layout || ids.length > 1
                    ? {
                          layout: board.initialLayout,
                          order: board.initialOrder,
                          pads: board.initialPads,
                          mine: board.initialMine,
                          ratios: board.ratios,
                          pitches: board.pitches,
                          shownRows: board.shownRows,
                      }
                    : { layout: {} }),
                titles: cards.titles,
                notes: cards.notes,
                views: cards.views,
            },
            live,
            undrawn: [],
            // The server reads every drawing, so the browser fills none.
            drawn: ids.filter((id) => !cards.unavailable[id]),
            unreadable: ids.filter((id) => cards.unavailable[id]),
            lost: [],
            slots: {},
            served,
            servedAt,
            createdAt: component.createdAt,
            citeAs,
        },
        component: {
            reasons,
            unavailable: cards.unavailable,
            files,
            fromContent: board.fromContent,
        },
    };
};

/** The embed of a component (`/embed/<id>`), the view an old share's embed is drawn with. */
export const ComponentEmbed = ({
    component,
    citeAs,
    footHost,
}: {
    component: Component;
    citeAs: string;
    footHost: boolean;
}) => <EmbedView {...componentEmbedOf(component, citeAs)} footHost={footHost} />;
