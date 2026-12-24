/**
 * A period as a reader sees it. The platform writes an observed span as an
 * ISO 8601 interval (`2018/2022`, `2018-01/2022-12`); the card shows it with
 * an en dash. A point period (`2023`, `2023-04`, `2023-04-05`) shows as it is.
 * CSV cells, JSON keys, URLs and sort order keep the platform's string.
 */
export const formatPeriod = (period: string): string => {
    const [start, end, ...rest] = period.split('/');

    return start && end && rest.length === 0 ? `${start}–${end}` : period;
};

/** A period's last point: a span (`2018/2022`) runs through its end. */
export const lastPoint = (period: string): string => period.split('/').at(-1) ?? period;

/** A window as a reader sees it: one period when it starts and ends on the
 *  same one ("2024"), else both ends with an en dash ("2020–2024"). */
export const formatWindow = ({ start, end }: { start: string; end: string }): string =>
    start === end ? formatPeriod(start) : `${formatPeriod(start)}–${formatPeriod(end)}`;

export type PeriodGrain = 'year' | 'month' | 'day';

/** The window a card draws, as dfo-apis states it on a component write or
 *  read: its first and last period in the frame's own grain, that grain,
 *  and N for a window of the latest N periods. Each is absent where the
 *  platform gave none. */
export type CardPeriod = {
    periodStart?: string;
    periodEnd?: string;
    periodGrain?: PeriodGrain;
    latestPeriods?: number;
};

/** The period row of a card's details. A card's period fields are its one
 *  source: the window as its span, labelled "Years" for a yearly window and
 *  "Period" for any other, and worded as the latest N periods of its grain
 *  ("Latest 5 years (2021–2025)") when the platform names the window a
 *  latest one. A card saved before the platform stated period fields carries
 *  none, and its row is then the span it was saved with (`saved`), labelled
 *  by its grain where it has one. Null when the card has neither. */
export const periodRow = (
    { periodStart, periodEnd, periodGrain, latestPeriods }: CardPeriod,
    saved?: { start: string; end: string; grain?: string } | null,
): { label: 'Years' | 'Period'; value: string } | null => {
    if (periodStart === undefined || periodEnd === undefined) {
        return saved
            ? {
                  label: saved.grain && saved.grain !== 'year' ? 'Period' : 'Years',
                  value: formatWindow(saved),
              }
            : null;
    }

    const span = formatWindow({ start: periodStart, end: periodEnd });
    const label = periodGrain === 'year' ? 'Years' : 'Period';

    if (latestPeriods === undefined || periodGrain === undefined) {
        return { label, value: span };
    }

    return {
        label,
        value: `Latest ${latestPeriods} ${periodGrain}${latestPeriods === 1 ? '' : 's'} (${span})`,
    };
};
