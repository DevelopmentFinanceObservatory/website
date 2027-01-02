/**
 * How recent a card's data is, as the platform wrote it, and the one line a
 * reader sees for a card or a canvas of them. A period ("2024", "2025-Q2")
 * prints in the platform's own form.
 */

import { cardDescription } from './infoPanel.ts';
import {
    cardFreshnessOf,
    endedText,
    isLiveCanvas,
    noteCovers,
    type LiveCanvas,
    staleText,
} from './liveCards.ts';
import { lastPoint } from './period.ts';
import { isEnded } from '../share/servedCard.ts';
import type { CardInfo, Widget } from '../chat/widgets.ts';

/** One card's data dates. Either is null when the card does not say. */
export type CardDataDates = { dataThrough: string | null; lastRefreshed: string | null };

/**
 * The card's data dates. A legacy card carries them in its provenance. A
 * described card's provenance holds lineage only, so its data runs through
 * the latest period its description names.
 */
export const cardDataDates = (info: CardInfo | undefined): CardDataDates => ({
    dataThrough:
        info?.dataThrough || (info && cardDescription(info)?.freshness.latest_period) || null,
    lastRefreshed: info?.lastRefreshed || null,
});

const pad = (value: number): string => String(value).padStart(2, '0');

// The last day of month `month` (1 to 12) of `year`, as YYYY-MM-DD.
const monthEnd = (year: number, month: number): string =>
    `${year}-${pad(month)}-${pad(new Date(Date.UTC(year, month, 0)).getUTCDate())}`;

// The day a period ends on, as YYYY-MM-DD: a year on 31 December, a half,
// quarter or month on its last day, and a day on itself. A period in another
// form keeps its own text, which sorts after the years it starts with.
const endDay = (period: string): string => {
    const [, yearText, part, index] = /^(\d{4})(?:-(H|Q|)(\d{1,2}))?$/.exec(period) ?? [];
    const year = Number(yearText);

    // A day ("2024-06-30") is its own end.
    if (!yearText) {
        return period;
    }

    if (index === undefined) {
        return `${year}-12-31`;
    }

    const months = { H: 6, Q: 3, '': 1 }[part ?? ''] ?? 1;

    return monthEnd(year, Number(index) * months);
};

// The distinct periods the cards name, by the day each ends.
const byEnd = (periods: readonly (string | null)[]): string[] =>
    [...new Set(periods.filter((period) => period !== null).map(lastPoint))]
        .map((point) => ({ point, end: endDay(point) }))
        .toSorted((a, b) => a.end.localeCompare(b.end) || a.point.localeCompare(b.point))
        .map(({ point }) => point);

/**
 * What "Data through" reads for these cards: the one period they all reach,
 * or the earliest and latest with an en dash ("2022–2024"). Null when there
 * are no cards or any card names no period, since a missing period could be
 * older or newer than the rest. Periods order by the day they end, so
 * "2024-06" comes before "2024", which runs to December.
 */
export const dataThroughText = (periods: readonly (string | null)[]): string | null => {
    const points = periods.includes(null) ? [] : byEnd(periods);
    const [first] = points;
    const last = points.at(-1);

    if (first === undefined || last === undefined) {
        return null;
    }

    return first === last ? first : `${first}–${last}`;
};

/** What "Data through" reads for a live canvas's data cards (`dataThroughText`).
 *  A card the share holds names the period of its live read, and none while
 *  that read is loading or has failed, since its period is not known yet. A
 *  card with no live state, such as one the owner added in Studio, names its
 *  own. */
export const liveDataThrough = (widgets: readonly Widget[], live: LiveCanvas): string | null =>
    dataThroughText(
        widgets
            .filter((widget) => widget.kind !== 'text')
            .map((widget) => {
                const state = live.states[widget.id];

                return state === undefined || state.status === 'ready'
                    ? cardDataDates(widget.info).dataThrough
                    : null;
            }),
    );

// What is said of a card whose slot is not up to date, or null.
const staleLineOf = (widget: Widget, live: LiveCanvas): string | null => {
    const freshness = cardFreshnessOf(live, widget.id);

    const through = liveDataThrough([widget], live);

    if (isEnded(freshness)) {
        return endedText(freshness, through);
    }

    return freshness === 'stale' ? staleText(through) : null;
};

/** What a card of a live canvas says on its face when its data may not be the
 *  latest or no longer updates, or undefined when it is current or the
 *  canvas's note says it for every card. */
export const faceStaleLine = (widget: Widget, live: LiveCanvas | undefined): string | undefined => {
    const freshness = isLiveCanvas(live) ? cardFreshnessOf(live, widget.id) : null;

    return live && freshness && !noteCovers(live, freshness)
        ? (staleLineOf(widget, live) ?? undefined)
        : undefined;
};

/** What a card's More Info says of how current its data is, from the slot a
 *  live canvas draws the card from. A `stale` or ended slot gives the words of
 *  the canvas's note. A `current` one says a card rendered live is live. Any other
 *  card, such as one on a page that does not know its slot's freshness, gives
 *  null. */
export const slotLineOf = (widget: Widget, live: LiveCanvas | undefined): string | null => {
    const freshness = isLiveCanvas(live) ? cardFreshnessOf(live, widget.id) : null;

    const line = live && freshness ? staleLineOf(widget, live) : null;

    if (line) {
        return line;
    }

    return freshness === 'current' &&
        widget.info &&
        cardDescription(widget.info)?.rendering === 'live'
        ? 'Drawn live from the latest data'
        : null;
};
