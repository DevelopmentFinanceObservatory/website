/** The dates on a source page's License & Updates block. `last_update` is a date or a timestamp,
 *  and `next_expected_update` is often a month ("2026-09"). Both read in UTC, so a timestamp names
 *  the same day on every reader's clock. */

const MONTH = /^(\d{4})-(\d{2})$/;
const DAY = /^(\d{4})-(\d{2})-(\d{2})(?:$|T)/;

const monthFormat = new Intl.DateTimeFormat('en-GB', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
});
const dayFormat = new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
});

type SourceDate = { date: Date; precision: 'month' | 'day' };

const utcDay = (year: number, month: number, day: number): Date | null => {
    const date = new Date(Date.UTC(year, month - 1, day));

    return date.getUTCMonth() === month - 1 && date.getUTCDate() === day ? date : null;
};

const parseSourceDate = (value: string): SourceDate | null => {
    const month = value.match(MONTH);
    const day = month ? null : value.match(DAY);
    const parts = (month ?? day)?.slice(1).map(Number);

    if (!parts) {
        return null;
    }

    const [year = 0, monthNumber = 0, dayNumber = 1] = parts;
    const date = utcDay(year, monthNumber, dayNumber);

    return date && { date, precision: month ? 'month' : 'day' };
};

const formatSourceDate = ({ date, precision }: SourceDate): string =>
    (precision === 'month' ? monthFormat : dayFormat).format(date);

/** "September 2026" for a month, "5 October 2026" for a date or a timestamp. Any other text stands
 *  as it is. */
export const sourceDateText = (value: string): string => {
    const parsed = parseSourceDate(value);

    return parsed ? formatSourceDate(parsed) : value;
};

// Spelt out because ICU's en-GB short form differs by version ("Sep", "Sept").
const SHORT_MONTHS = [
    'Jan',
    'Feb',
    'Mar',
    'Apr',
    'May',
    'Jun',
    'Jul',
    'Aug',
    'Sep',
    'Oct',
    'Nov',
    'Dec',
];

/** "28 Sep 2026", the citation guide's short form. `date` is a day's UTC start. */
export const shortDateText = (date: Date): string =>
    `${date.getUTCDate()} ${SHORT_MONTHS[date.getUTCMonth()]} ${date.getUTCFullYear()}`;

export const refreshOverdue = (value: string, now: Date): boolean => {
    const parsed = parseSourceDate(value);

    if (!parsed) {
        return false;
    }

    const due = parsed.date.getUTCFullYear() * 12 + parsed.date.getUTCMonth();

    return due < now.getUTCFullYear() * 12 + now.getUTCMonth();
};

/** `markOverdue` is set only for DFO's own imports, the refreshes DFO runs. */
export const nextRefreshText = (value: string, now: Date, markOverdue: boolean): string =>
    markOverdue && refreshOverdue(value, now)
        ? `${sourceDateText(value)} (overdue)`
        : sourceDateText(value);
