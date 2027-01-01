/** A card's unit change. The offer comes on the card's `component.created` frame (`unit_change`)
 *  and stays on the widget, so a saved conversation reopens with it. */

import type { Widget } from '../chat/widgets.ts';
import type { StreamRefusal } from './studioClient.ts';
import { servesUnit, unitText } from './unitChoice.ts';
import type { ApplyUnit, UnitChoice, UnitOffer } from './wire.ts';

export type CardUnitChange = { title: string; offer: UnitOffer; request: ApplyUnit };

export const cardUnitOffer = (widget: Widget): UnitOffer | null =>
    widget.kind === 'text' ? null : (widget.unitChange?.offer ?? null);

/** Null when the card has no offer or no turn to name. A current unit has no base year. */
export const cardUnitChange = (
    widget: Widget & { turn: number },
    title: string,
    unit: UnitChoice,
): CardUnitChange | null => {
    const change = widget.kind === 'text' ? undefined : widget.unitChange;

    if (!change || widget.kind === 'text' || widget.turn < 1) {
        return null;
    }

    return {
        title,
        offer: change.offer,
        request: {
            component_id: widget.ref?.component_id ?? widget.id,
            spec_id: change.spec_id,
            turn: widget.turn,
            unit:
                unit.prices === 'constant'
                    ? { currency: unit.currency, prices: unit.prices, base_year: unit.base_year }
                    : { currency: unit.currency, prices: unit.prices },
        },
    };
};

/** Rebuilds a change made for another card for `widget`, the card standing in its place. Null when
 *  that card's offer does not take the unit. */
export const retargetUnitChange = (
    change: CardUnitChange,
    widget: Widget & { turn: number },
): CardUnitChange | null => {
    const offer = cardUnitOffer(widget);
    const { unit } = change.request;

    return offer && servesUnit(offer, unit) ? cardUnitChange(widget, change.title, unit) : null;
};

export const changeUnitText = ({ offer, request }: CardUnitChange): string =>
    unitText(offer, request.unit);

/** The constraint id of a refused unit change whose card is gone or reads another spec. */
export const SCOPE_CHOICE_STALE = 'scope_choice_stale';

/** A stale refusal means the card's offer is dead, so the card should stop offering it. */
export const unitRefusalStale = (refusal: StreamRefusal): boolean =>
    unitRefusalDetail(refusal) !== null && refusal.error?.constraint_id === SCOPE_CHOICE_STALE;

export const unitRefusalDetail = (refusal: StreamRefusal): string | null =>
    refusal.status === 422 && refusal.error?.pointer?.startsWith('/apply_unit')
        ? refusal.error.detail
        : null;

/** For a conversation reopened without its harness session, which has none of the cards the offers
 *  move. */
export const withoutCardOffers = <TWidget extends Widget>(widgets: TWidget[]): TWidget[] =>
    widgets.map((widget) =>
        widget.kind !== 'text' && (widget.unitChange || widget.cardChanges)
            ? { ...widget, unitChange: undefined, cardChanges: undefined }
            : widget,
    );
