/** About 8 rows fit in .slotMenuScroll under its rem(280) cap. */
export const FILTER_VISIBLE_THRESHOLD = 8;

export function shouldShowOptionFilter(optionCount: number): boolean {
    return optionCount > FILTER_VISIBLE_THRESHOLD;
}

export function filterOptionsByQuery<T>(
    options: T[],
    query: string,
    getLabel: (option: T) => string,
): T[] {
    const needle = query.trim().toLowerCase();

    if (!needle) return options;

    return options.filter((option) => getLabel(option).toLowerCase().includes(needle));
}

const countFormat = new Intl.NumberFormat('en');

export const optionFilterCount = (shown: number, total: number): string =>
    shown === total
        ? `${countFormat.format(total)} listed`
        : `${countFormat.format(shown)} of ${countFormat.format(total)} listed`;
