/**
 * The cards a share's embed draws (`embedCardsOf`), as the text after its
 * frame reads them (`embedPlanOf`). The share's embed text route builds the
 * plan from the share it reads, and the Library page from the share's cached
 * cards (`cachedShareCards`), which hold the plan built from the same read,
 * so both assemble the text (`embedTextFor` in src/lib/studio/embedFallback.ts)
 * over one list of cards.
 *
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

/** What the fallback knows of one card the embed draws, by its payload id:
 *  what its info states (`CardStatement`) and whether its values make a
 *  row, with the slot it reads (null for a stored card); nothing to state,
 *  as for a note or a card with no data; what dfo-apis refused for good; or
 *  what it does not have, from a read that failed or ran late, with the slot
 *  it reads. The rows themselves are never built here. */
export type EmbedCard = { id: string } & (
    | { state: 'drawn'; text: CardStatement; rows: boolean; target: SlotTarget | null }
    | { state: 'settled' }
    | { state: 'refused' }
    | { state: 'unavailable'; target: SlotTarget | null }
);

/** A card the embed draws: one read from slot target `target`, holding
 *  `held` until the read fills it, or one whose text is known from the share
 *  alone (`known`), a note or a stored card. */
export type EmbedPlanCard =
    { id: string; target: SlotTarget; held: Widget } | { id: string; known: EmbedCard };

/** The share whose embed the text follows, with the ids of the data cards
 *  its page shows (`shownDataCardIds`), and the cards its embed draws, in
 *  order. Plain JSON, so the cache can hold it. */
export type EmbedPlan = {
    share: {
        id: string;
        kind: Exclude<ShareKind, 'search'>;
        mode: ShareRecord['mode'];
        dataIds: string[];
    };
    cards: EmbedPlanCard[];
};

/** The info and values drawn or stored card `widget` holds, or null for a
 *  note or a card with no data (`holdsData`). */
export const heldValuesOf = (
    widget: Widget,
): { info: CardInfo | undefined; values: CardValues } | null =>
    widget.kind !== 'text' && widget.data ? { info: widget.info, values: widget.data } : null;

/** What card `id` of share `shareId` states from its `info` and `values`,
 *  reading `target`. A card whose info or values cannot be read is logged
 *  and states nothing (null). */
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

/**
 * The plan of `record`'s embed text, from `view`, the record's view read
 * with no slot reads (`readRecordView` with `read: false`): each card its
 * embed draws (`embedCardsOf`), a live data card with a slot target read
 * from it, a stored card known from its payload, and a note known to state
 * nothing.
 */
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

/** Whether nothing updates any more what the embed `plan` names draws, from its cards' `loads`:
 *  the slot of every data card, at least one, has ended. A card not drawn may still update, as
 *  the canvas's own note has it. */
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
