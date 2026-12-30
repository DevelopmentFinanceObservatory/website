/**
 * Pure decisions for the pickers' filter boxes: when a list earns one
 * (FILTER_VISIBLE_THRESHOLD), which options its text leaves, and the count
 * under it.
 */

/** About 8 rows fit in a menu's scroll region (.slotMenuScroll) under its
 *  body's rem(280) cap. A list longer than 8 shows a filter box. */
export const FILTER_VISIBLE_THRESHOLD = 8;

/** Whether a list this long earns a filter box at all. */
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

/** The line under a list's filter box: how many options the filter leaves
 *  of the list's total ("12 of 216 listed"), or the total alone while the
 *  filter hides none ("216 listed"). */
export const optionFilterCount = (shown: number, total: number): string =>
    shown === total
        ? `${countFormat.format(total)} listed`
        : `${countFormat.format(shown)} of ${countFormat.format(total)} listed`;
