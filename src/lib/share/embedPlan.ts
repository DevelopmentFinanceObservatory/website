/**
 * The cards a share's embed draws, as the text after its frame reads them. The embed text route and
 * the Library page both build the text from this plan, so they cover one list of cards.
 * Server-only, without a `server-only` import so `node --test` can load it.
 */

import type { ShareRecord } from '../chat/apisShares.ts';
import type { ShareKind } from '../chat/sharePrune.ts';
import type { CardInfo, CardValues, Widget } from '../chat/widgets.ts';
import { embedCardsOf, isLiveDataCard, type ReadView } from '../studio/liveCards.ts';
import { shownDataCardIds } from '../studio/slotCards.ts';
import { type CardStatement, cardStatementOf, hasRows } from './cardFacts.ts';
import { type CardLoad, type SlotTarget, slotTargetOf, type ValuesLoad } from './cardLoad.ts';
import { isEnded } from './servedCard.ts';

/** What the text knows of one card: what it states and whether its values make a row, nothing to
 *  state, a refusal for good, or a read that failed or ran late. `target` is null for a stored
 *  card. The rows are never built here. */
export type EmbedCard = { id: string } & (
    | { state: 'drawn'; text: CardStatement; rows: boolean; target: SlotTarget | null }
    | { state: 'settled' }
    | { state: 'refused' }
    | { state: 'unavailable'; target: SlotTarget | null }
);

export type EmbedPlanCard =
    { id: string; target: SlotTarget; held: Widget } | { id: string; known: EmbedCard };

/** `cards` is in the embed's order. Plain JSON, so the cache can store it. */
export type EmbedPlan = {
    share: {
        id: string;
        kind: Exclude<ShareKind, 'search'>;
        mode: ShareRecord['mode'];
        dataIds: string[];
    };
    cards: EmbedPlanCard[];
};

export const heldValuesOf = (
    widget: Widget,
): { info: CardInfo | undefined; values: CardValues } | null =>
    widget.kind !== 'text' && widget.data ? { info: widget.info, values: widget.data } : null;

/** A card whose info or values cannot be read is logged and states nothing (null). */
export const drawnOf = (
    shareId: string,
    id: string,
    { info, values }: { info: CardInfo | undefined; values: CardValues },
    target: SlotTarget | null,
): EmbedCard | null => {
    try {
        return { id, state: 'drawn', text: cardStatementOf(info), rows: hasRows(values), target };
    } catch (error) {
        console.error('embed_fallback_card_failed', {
            share: shareId,
            card: id,
            error: String(error),
        });

        return null;
    }
};

export const embedPlanOf = (
    record: ShareRecord & { kind: Exclude<ShareKind, 'search'> },
    view: Pick<ReadView, 'kind' | 'saved' | 'slots'>,
): EmbedPlan => ({
    share: {
        id: record.id,
        kind: record.kind,
        mode: record.mode,
        dataIds: shownDataCardIds(record),
    },
    cards: embedCardsOf(view).map((widget): EmbedPlanCard => {
        const { id } = widget;
        const settled = { id, state: 'settled' } as const;

        if (!isLiveDataCard(widget)) {
            return { id, known: settled };
        }

        const slot = view.slots[id];
        const target = slot === undefined ? null : slotTargetOf(record, slot);

        if (target) {
            return { id, target, held: widget };
        }

        const held = heldValuesOf(widget);

        return { id, known: (held && drawnOf(record.id, id, held, null)) ?? settled };
    }),
});

/** True when the slot of every data card, at least one, has ended. A card not drawn may still
 *  update. */
export const planEnded = (
    { share: { dataIds }, cards }: EmbedPlan,
    loads: ReadonlyMap<string, CardLoad | ValuesLoad>,
): boolean => {
    const data = cards.filter(({ id }) => dataIds.includes(id));

    return (
        data.length > 0 &&
        data.every(({ id }) => {
            const load = loads.get(id);

            return load !== undefined && 'freshness' in load && isEnded(load.freshness);
        })
    );
};
