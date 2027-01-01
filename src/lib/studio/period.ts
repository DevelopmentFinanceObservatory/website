/** Display only: CSV cells, JSON keys, URLs and sort order keep the platform's ISO 8601 string. */
export const formatPeriod = (period: string): string => {
    const [start, end, ...rest] = period.split('/');

    return start && end && rest.length === 0 ? `${start}–${end}` : period;
};

export const lastPoint = (period: string): string => period.split('/').at(-1) ?? period;

export const formatWindow = ({ start, end }: { start: string; end: string }): string =>
    start === end ? formatPeriod(start) : `${formatPeriod(start)}–${formatPeriod(end)}`;

export type PeriodGrain = 'year' | 'month' | 'day';

export type CardPeriod = {
    periodStart?: string;
    periodEnd?: string;
    periodGrain?: PeriodGrain;
    latestPeriods?: number;
};

/** A card saved before the platform stated period fields shows the span it was saved with
 *  (`saved`). Null when the card has neither. */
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
