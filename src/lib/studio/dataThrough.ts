/**
 * How recent a card's data is, as the platform wrote it, and the one line a
 * reader sees for a card or a canvas of them. A period ("2024", "2025-Q2")
 * prints in the platform's own form.
 */

import { cardDescription } from './infoPanel.ts';
import { isLiveCanvas, isStaleCard, type LiveCanvas, staleText } from './liveCards.ts';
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

// The period's last point: a span ("2018/2022") runs through its end.
const lastPoint = (period: string): string => period.split('/').at(-1) ?? period;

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

/** What a card's More Info says of its data when a live canvas draws the card
 *  from a `stale` slot, in the words of the canvas's note, or null for any
 *  other card. */
export const staleNoteOf = (widget: Widget, live: LiveCanvas | undefined): string | null =>
    isLiveCanvas(live) && isStaleCard(live, widget.id)
        ? staleText(liveDataThrough([widget], live))
        : null;
