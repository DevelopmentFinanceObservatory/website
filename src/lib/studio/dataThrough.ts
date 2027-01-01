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

export type CardDataDates = { dataThrough: string | null; lastRefreshed: string | null };

export const cardDataDates = (info: CardInfo | undefined): CardDataDates => ({
    dataThrough:
        info?.dataThrough || (info && cardDescription(info)?.freshness.latest_period) || null,
    lastRefreshed: info?.lastRefreshed || null,
});

const pad = (value: number): string => String(value).padStart(2, '0');

const monthEnd = (year: number, month: number): string =>
    `${year}-${pad(month)}-${pad(new Date(Date.UTC(year, month, 0)).getUTCDate())}`;

// A period in another form keeps its own text, which sorts after the years it starts with.
const endDay = (period: string): string => {
    const [, yearText, part, index] = /^(\d{4})(?:-(H|Q|)(\d{1,2}))?$/.exec(period) ?? [];
    const year = Number(yearText);

    if (!yearText) {
        return period;
    }

    if (index === undefined) {
        return `${year}-12-31`;
    }

    const months = { H: 6, Q: 3, '': 1 }[part ?? ''] ?? 1;

    return monthEnd(year, Number(index) * months);
};

const byEnd = (periods: readonly (string | null)[]): string[] =>
    [...new Set(periods.filter((period) => period !== null).map(lastPoint))]
        .map((point) => ({ point, end: endDay(point) }))
        .toSorted((a, b) => a.end.localeCompare(b.end) || a.point.localeCompare(b.point))
        .map(({ point }) => point);

/**
 * Null when any card names no period, since a missing one could be older or newer than the rest.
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

/** `dataThroughText` of a live canvas's data cards. A card whose live read is loading or has failed
 *  names no period, since it is not known yet. */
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

const staleLineOf = (widget: Widget, live: LiveCanvas): string | null => {
    const freshness = cardFreshnessOf(live, widget.id);

    const through = liveDataThrough([widget], live);

    if (isEnded(freshness)) {
        return endedText(freshness, through);
    }

    return freshness === 'stale' ? staleText(through) : null;
};

/** Undefined when the card is current or the canvas's note says it for every card. */
export const faceStaleLine = (widget: Widget, live: LiveCanvas | undefined): string | undefined => {
    const freshness = isLiveCanvas(live) ? cardFreshnessOf(live, widget.id) : null;

    return live && freshness && !noteCovers(live, freshness)
        ? (staleLineOf(widget, live) ?? undefined)
        : undefined;
};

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
