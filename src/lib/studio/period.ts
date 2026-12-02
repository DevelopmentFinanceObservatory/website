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

/** A window as a reader sees it: one period when it starts and ends on the
 *  same one ("2024"), else both ends with an en dash ("2020–2024"). */
export const formatWindow = ({ start, end }: { start: string; end: string }): string =>
    start === end ? formatPeriod(start) : `${formatPeriod(start)}–${formatPeriod(end)}`;

// A period's position on its own calendar, so two periods of one kind subtract
// to a count. Null for a period no count can be read from.
const ordinalOf = (period: string): { kind: string; index: number } | null => {
    const year = /^(\d{4})$/.exec(period);
    const month = /^(\d{4})-(\d{2})$/.exec(period);
    const quarter = /^(\d{4})-Q([1-4])$/.exec(period);

    if (year) return { kind: 'year', index: Number(year[1]) };
    if (month) return { kind: 'month', index: Number(month[1]) * 12 + Number(month[2]) };
    if (quarter) return { kind: 'quarter', index: Number(quarter[1]) * 4 + Number(quarter[2]) };

    return null;
};

/** The Years row of a card's details: its window, and for a card whose
 *  window rolls, the count of periods it holds ("Latest 5 years
 *  (2021–2025)"). A window that is not yearly reads "periods". Null when the
 *  card has no window. */
export const yearsDetail = ({
    years,
    periodMode,
}: {
    years: { start: string; end: string } | null;
    periodMode?: 'fixed' | 'rolling';
}): string | null => {
    if (!years) {
        return null;
    }

    const span = formatWindow(years);
    const start = ordinalOf(years.start);
    const end = ordinalOf(years.end);

    if (periodMode !== 'rolling' || !start || start.kind !== end?.kind || end.index < start.index) {
        return span;
    }

    const count = end.index - start.index + 1;
    const noun = start.kind === 'year' ? 'year' : 'period';

    return `Latest ${count} ${noun}${count === 1 ? '' : 's'} (${span})`;
};
