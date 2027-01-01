/** The `Change` rows on a card's page. A change is a silent turn: its user message has `edit`,
 *  which names the card and the row, and its reply has text only when the harness refused it. */

import { capitalise } from '../capitalise.ts';
import type { Widget } from '../chat/widgets.ts';
import { cardUnitOffer, SCOPE_CHOICE_STALE } from './cardUnit.ts';
import { CHANGE_REFUSAL_CODES, type ChangeRefusalCode } from './changeRefusalCodes.ts';
import type { StreamRefusal } from './studioClient.ts';
import { baseYears, priceRows, servesUnit, unitText } from './unitChoice.ts';
import type {
    ApplyChange,
    CardChangeMark,
    PlaceOption,
    PlacesLabel,
    UnitChoice,
    UnitOffer,
    WindowOffer,
} from './wire.ts';

export type ChangeRowKey = 'unit' | 'years' | 'shows';

/** The mark on a card change's prompt. `role` is set for a change of places. */
export type ChangeEdit = { card: string; row: ChangeRowKey; role?: string };

const MARK_ROWS: Record<CardChangeMark['kind'], ChangeRowKey> = {
    unit: 'unit',
    window: 'years',
    places: 'shows',
};

export const editOfMark = (mark: CardChangeMark): ChangeEdit => ({
    card: mark.component_id,
    row: MARK_ROWS[mark.kind],
    ...(mark.role ? { role: mark.role } : {}),
});

export type ChangeOffer =
    | { key: 'unit'; id: 'unit'; offer: UnitOffer; current: UnitChoice }
    | { key: 'years'; id: 'years'; specId: string; window: WindowOffer }
    | {
          key: 'shows';
          id: string;
          specId: string;
          role: string;
          label: string;
          multiple: boolean;
          max: number;
          chosen: PlaceOption[];
      };

/** Where the reader's last change to a row stands. `code` is the harness's refusal code when it
 *  sent one, absent when only its closing sentence gave the refusal. `dropped` is set when the
 *  change queue dropped the change. */
export type ChangeStatus =
    | { state: 'idle' }
    | { state: 'pending' }
    | { state: 'refused'; detail: string; code?: ChangeRefusalCode; dropped?: true };

const unitChoices = (offer: UnitOffer): boolean =>
    offer.currencies.length > 1 ||
    priceRows(offer, offer.start).length > 1 ||
    baseYears(offer, offer.start).length > 1;

const unitOffer = (widget: Widget & { turn: number }): ChangeOffer[] => {
    const offer = cardUnitOffer(widget);

    // A card with no turn to name cannot send the change. An offer that does not serve its own
    // starting unit is one the card does not read, so the harness would refuse any pick from it.
    if (!offer || widget.turn < 1 || !servesUnit(offer, offer.start) || !unitChoices(offer)) {
        return [];
    }

    return [{ key: 'unit', id: 'unit', offer, current: offer.start }];
};

/** The years with data, each of which a range can start or end on. */
export const windowYears = (window: WindowOffer): number[] => {
    const missing = new Set(window.missing_years ?? []);
    const years: number[] = [];

    for (let year = window.first_year; year <= window.last_year; year += 1) {
        if (!missing.has(year)) years.push(year);
    }

    return years;
};

/** Whether the harness takes the range: both ends are years with data, and may be the same year. A
 *  `single` window takes one year only. */
export const windowServes = (window: WindowOffer, from: number, to: number): boolean => {
    const years = windowYears(window);

    return (window.single ? from === to : from <= to) && years.includes(from) && years.includes(to);
};

export const windowChanged = (window: WindowOffer, from: number, to: number): boolean =>
    from !== window.start_year || to !== window.end_year;

const yearsOffer = (widget: Widget): ChangeOffer[] => {
    const changes = widget.kind === 'text' ? undefined : widget.cardChanges;
    const window = changes?.window;

    if (!changes || !window) return [];

    const ends = windowYears(window).length;
    const ranges = window.single ? ends : (ends * (ends + 1)) / 2;
    const drawsOne = windowServes(window, window.start_year, window.end_year);

    return ranges > (drawsOne ? 1 : 0)
        ? [{ key: 'years', id: 'years', specId: changes.spec_id, window }]
        : [];
};

// The words the site's search pages use for the two sides of a flow. Any other role is the place
// the card shows.
const ROLE_LABELS: Record<string, { one: string; many: string }> = {
    origin: { one: 'Provider', many: 'Providers' },
    destination: { one: 'Recipient', many: 'Recipients' },
};

export const roleLabel = (role: string, multiple: boolean, label?: PlacesLabel): string => {
    const own = multiple ? label?.plural : label?.singular;

    if (own?.trim()) return capitalise(own.trim());

    const words = ROLE_LABELS[role];

    return words ? (multiple ? words.many : words.one) : 'Shows';
};

const showsOffers = (widget: Widget): ChangeOffer[] => {
    const changes = widget.kind === 'text' ? undefined : widget.cardChanges;

    if (!changes) return [];

    return (changes.places ?? [])
        .filter((places) => places.chosen.length > 0)
        .map((places) => {
            // The card's own `max`. An older card without one takes the request's cap.
            const max = places.multiple ? Math.min(places.max ?? MAX_PLACES, MAX_PLACES) : 1;
            const multiple = max > 1;

            return {
                key: 'shows',
                id: `shows:${places.role}`,
                specId: changes.spec_id,
                role: places.role,
                label: roleLabel(places.role, multiple, places.label),
                multiple,
                max,
                chosen: places.chosen,
            };
        });
};

/** A card whose offer went stale has none of that offer, since the refusal clears it from the
 *  widget. */
export const changeOffers = (widget: Widget & { turn: number }): ChangeOffer[] => [
    ...unitOffer(widget),
    ...yearsOffer(widget),
    ...showsOffers(widget),
];

export const offerText = (offer: ChangeOffer): string => {
    switch (offer.key) {
        case 'unit':
            return unitText(offer.offer, offer.current);
        case 'years':
            return yearsText(offer.window.start_year, offer.window.end_year);
        case 'shows':
            return placesText(offer.chosen);
    }
};

export const yearsText = (from: number, to: number): string =>
    from === to ? `${from}` : `${from} to ${to}`;

export const placesText = (places: readonly PlaceOption[]): string => {
    const labels = places.map((place) => place.label);
    const last = labels.pop();

    return labels.length > 0 ? `${labels.join(', ')} and ${last}` : (last ?? '');
};

export const pickablePlaces = (
    shown: readonly PlaceOption[],
    options: readonly PlaceOption[],
): PlaceOption[] => {
    const seen = new Set<string>();

    return [...shown, ...options].filter((place) => {
        if (seen.has(place.id)) return false;

        seen.add(place.id);

        return true;
    });
};

export const placeMatches = (place: PlaceOption, filter: string): boolean =>
    place.label.toLocaleLowerCase().includes(filter.trim().toLocaleLowerCase());

export const placesChanged = (
    shown: readonly PlaceOption[],
    picked: readonly PlaceOption[],
): boolean => {
    const ids = new Set(shown.map((place) => place.id));

    return picked.length !== ids.size || picked.some((place) => !ids.has(place.id));
};

export type CardChangeRequest = {
    title: string;
    row: 'years' | 'shows';
    role?: string;
    label: string;
    words: string;
    request: ApplyChange;
};

const componentIdOf = (widget: Widget): string =>
    widget.kind === 'text' ? widget.id : (widget.ref?.component_id ?? widget.id);

/** Null when the card offers no such range. */
export const yearsChange = (
    widget: Widget,
    title: string,
    from: number,
    to: number,
): CardChangeRequest | null => {
    const offer = yearsOffer(widget)[0];

    if (offer?.key !== 'years' || !windowServes(offer.window, from, to)) return null;

    return {
        title,
        row: 'years',
        label: 'Years',
        words: yearsText(from, to),
        request: {
            component_id: componentIdOf(widget),
            spec_id: offer.specId,
            change: { kind: 'window', start_year: from, end_year: to },
        },
    };
};

export const MAX_PLACES = 50;

export const placesChange = (
    widget: Widget,
    title: string,
    role: string,
    places: readonly PlaceOption[],
): CardChangeRequest | null =>
    placesRequest(
        widget,
        title,
        role,
        places.map((place) => place.id),
        placesText(places),
    );

const placesRequest = (
    widget: Widget,
    title: string,
    role: string,
    entities: readonly string[],
    words: string,
): CardChangeRequest | null => {
    const offer = showsOffers(widget).find((other) => other.key === 'shows' && other.role === role);

    if (offer?.key !== 'shows' || entities.length === 0 || entities.length > offer.max) {
        return null;
    }

    return {
        title,
        row: 'shows',
        role,
        label: offer.label,
        words,
        request: {
            component_id: componentIdOf(widget),
            spec_id: offer.specId,
            change: { kind: 'places', role, entities: [...entities] },
        },
    };
};

/** Rebuilds a change made for another card for `widget`, the card standing in its place. Null when
 *  that card's offer does not take the change. */
export const retargetChange = (
    change: CardChangeRequest,
    widget: Widget,
): CardChangeRequest | null => {
    const asked = change.request.change;

    return asked.kind === 'window'
        ? yearsChange(widget, change.title, asked.start_year, asked.end_year)
        : placesRequest(widget, change.title, asked.role, asked.entities, change.words);
};

export const CHANGE_REFUSALS = [
    SCOPE_CHOICE_STALE,
    'change_not_offered',
    'change_no_data',
] as const;

/** The constraint id of the 503 when the harness could not read the places a card can change to. */
export const PLACE_OPTIONS_UNAVAILABLE = 'place_options_unavailable';

/** The error of the 503 when the deployment cannot list places at all. */
export const CAPABILITY_UNAVAILABLE = 'capability_unavailable';

export const changeRefusalCode = (refusal: StreamRefusal): ChangeRefusalCode | null => {
    const named = [refusal.error?.constraint_id, refusal.error?.error];

    return CHANGE_REFUSAL_CODES.find((code) => named.includes(code)) ?? null;
};

/** Null for a refusal of anything but a change of years or places: a 422 with a pointer under
 *  `/apply_change`, or a 503 because the places could not be read or cannot be listed. */
export const changeRefusalDetail = (refusal: StreamRefusal): string | null => {
    const { error } = refusal;

    if (refusal.status === 422 && error?.pointer?.startsWith('/apply_change')) {
        return error.detail;
    }

    return refusal.status === 503 &&
        (error?.constraint_id === PLACE_OPTIONS_UNAVAILABLE ||
            error?.error === CAPABILITY_UNAVAILABLE)
        ? error.detail
        : null;
};

export const changeRefusalStale = (refusal: StreamRefusal): boolean =>
    changeRefusalDetail(refusal) !== null && refusal.error?.constraint_id === SCOPE_CHOICE_STALE;

export type ChangeMessage = {
    role: 'user' | 'bot';
    text: string;
    edit?: ChangeEdit;
    refusal?: ChangeRefusalCode;
};

export type QueuedChange = {
    unit?: { request: { component_id: string } };
    change?: { row: ChangeRowKey; role?: string; request: { component_id: string } };
};

// `applyUnit` writes a refusal reply in italics.
const refusalText = (text: string): string => text.trim().replace(/^_([\s\S]*)_$/, '$1');

export const editedCard = (message: ChangeMessage): string | undefined =>
    message.role === 'user' ? message.edit?.card : undefined;

const queuedFor = (item: QueuedChange, cardId: string, key: ChangeRowKey, role?: string) =>
    key === 'unit'
        ? item.unit?.request.component_id === cardId
        : item.change?.request.component_id === cardId &&
          item.change.row === key &&
          item.change.role === role;

export type DroppedChange = { card: string; row: ChangeRowKey; role?: string; detail: string };

/** How a change a card page sent was refused, or null while it stands. `standing` is the standing
 *  card and those it replaced, empty once the chain left the canvas, when only the queue's drop
 *  (`dropped`) can say. `why` is `queue` for a drop, else the harness's code, else `assistant`. */
export const sentRefusal = (
    sent: { card: string; key: ChangeRowKey; role?: string },
    standing: readonly string[],
    status: ChangeStatus | undefined,
    dropped: readonly DroppedChange[],
): { detail: string; why: ChangeRefusalCode | 'assistant' | 'queue' } | null => {
    if (standing.includes(sent.card) && status?.state === 'refused') {
        return {
            detail: status.detail,
            why: status.dropped ? 'queue' : (status.code ?? 'assistant'),
        };
    }

    const drop = dropped.find(
        (one) => one.card === sent.card && one.row === sent.key && one.role === sent.role,
    );

    return drop ? { detail: drop.detail, why: 'queue' } : null;
};

export type ChangePause = 'plan' | 'question';

/** Why a card's `Change` rows wait, or null when they can go. The harness closes a paused turn when
 *  it admits the next, so a change would discard a waiting question or plan. */
export const changesHeld = (
    plan: { live: boolean } | null,
    question: unknown | null = null,
): string | null => {
    if (question) return 'Answer the question to change this card.';

    return plan?.live ? 'Approve or cancel the plan to change this card.' : null;
};

const PAUSE_DROPS: Record<ChangePause, string> = {
    plan: 'A plan came before this change went. Approve or cancel the plan, then change the card.',
    question: 'A question came before this change went. Answer it, then change the card.',
};

/** Takes the card changes out of the queue once a pause arrives, since sending one would discard
 *  the pause. Every other item stays, in order. */
export const dropChangesForPause = <TItem extends QueuedChange>(
    queue: readonly TItem[],
    pause: ChangePause,
): { kept: TItem[]; dropped: DroppedChange[] } => {
    const kept: TItem[] = [];
    const dropped: DroppedChange[] = [];

    for (const item of queue) {
        const card = item.unit?.request.component_id ?? item.change?.request.component_id;

        if (card === undefined) {
            kept.push(item);
        } else {
            dropped.push({
                card,
                row: item.unit ? 'unit' : (item.change?.row ?? 'years'),
                ...(item.change?.role !== undefined && { role: item.change.role }),
                detail: PAUSE_DROPS[pause],
            });
        }
    }

    return { kept, dropped };
};

export const changeRowId = (key: ChangeRowKey, role?: string): string =>
    key === 'shows' ? `shows:${role ?? ''}` : key;

/** One status per offer. A stale refusal withdraws the offer it refused, so the row of the last
 *  change is kept while that change is pending or refused, and its reason stays until the reader
 *  asks another change of the card or a replacement takes its place. */
export const changeStatuses = ({
    offers,
    ...read
}: Omit<Parameters<typeof changeStatus>[0], 'key' | 'role'> & {
    offers: readonly ChangeOffer[];
}): Map<string, ChangeStatus> => {
    const statuses = new Map(
        offers.map((offer): [string, ChangeStatus] => [
            offer.id,
            changeStatus({
                ...read,
                key: offer.key,
                ...(offer.key === 'shows' && { role: offer.role }),
            }),
        ]),
    );
    const cardIds = [read.cardId, ...(read.replaced ?? [])];
    const last = read.messages.findLast((message) => {
        const card = editedCard(message);

        return card !== undefined && cardIds.includes(card);
    })?.edit;

    if (!last || statuses.has(changeRowId(last.row, last.role))) return statuses;

    const status = changeStatus({
        ...read,
        key: last.row,
        ...(last.role !== undefined && { role: last.role }),
    });

    if (status.state !== 'idle') statuses.set(changeRowId(last.row, last.role), status);

    return statuses;
};

export const changeQueued = (
    queued: readonly QueuedChange[],
    cardIds: readonly string[],
    key: ChangeRowKey,
    role?: string,
): boolean => queued.some((item) => cardIds.some((id) => queuedFor(item, id, key, role)));

/**
 * Where the last change to a row stands. `replaced` lists the cards `cardId` took the place of,
 * since a change asked of one of them is the standing card's.
 * Refused when the queue dropped the change, or when the reply to a change of `cardId` itself has
 * text. A change that succeeded is idle: the card then has a new id that no edit turn names yet.
 */
export const changeStatus = ({
    messages,
    thinking,
    cardId,
    key,
    role,
    replaced = [],
    queued = [],
    dropped = [],
}: {
    messages: readonly ChangeMessage[];
    thinking: boolean;
    cardId: string;
    key: ChangeRowKey;
    role?: string;
    replaced?: readonly string[];
    queued?: readonly QueuedChange[];
    dropped?: readonly DroppedChange[];
}): ChangeStatus => {
    const cardIds = [cardId, ...replaced];

    if (changeQueued(queued, cardIds, key, role)) {
        return { state: 'pending' };
    }

    const drop = dropped.findLast(
        (item) => item.card === cardId && item.row === key && item.role === role,
    );

    if (drop) {
        return { state: 'refused', detail: drop.detail, dropped: true };
    }

    const at = messages.findLastIndex((message) => {
        const card = editedCard(message);

        return (
            card !== undefined &&
            cardIds.includes(card) &&
            message.edit?.row === key &&
            message.edit.role === role
        );
    });

    if (at < 0) {
        return { state: 'idle' };
    }

    const lastAsked = messages.findLastIndex((message) => message.role === 'user') === at;

    if (thinking && lastAsked) {
        return { state: 'pending' };
    }

    // A refusal of a change asked of a card since replaced is that card's.
    const asked = messages[at];

    if (!asked || editedCard(asked) !== cardId) {
        return { state: 'idle' };
    }

    const reply = messages[at + 1];
    const detail = reply?.role === 'bot' ? refusalText(reply.text) : '';
    const code = reply?.refusal;

    return detail ? { state: 'refused', detail, ...(code && { code }) } : { state: 'idle' };
};
