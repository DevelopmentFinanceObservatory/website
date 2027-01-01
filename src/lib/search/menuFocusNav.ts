/** The pure half of menuContentKeys.ts, so it can be tested without a DOM. */

export type MenuFocusKind = 'row' | 'filter' | 'field';

const STEP_KEYS = new Set(['ArrowDown', 'ArrowUp', 'Home', 'End']);

export function isMenuFocusNavKey(key: string): boolean {
    return STEP_KEYS.has(key);
}

/**
 * `loop` must match the `loop` prop this menu's Content or SubContent passes Radix. Home and End
 * belong to a field that has focus, so only a row (or nothing, -1) hands them here. From -1,
 * ArrowDown enters at the first stop and ArrowUp at the last.
 */
export function nextMenuFocusIndex(
    kinds: MenuFocusKind[],
    currentIndex: number,
    key: string,
    { loop }: { loop: boolean },
): number | null {
    if (kinds.length === 0 || !isMenuFocusNavKey(key)) return null;

    const isHomeOrEnd = key === 'Home' || key === 'End';
    const currentKind = currentIndex >= 0 ? kinds[currentIndex] : null;

    if (isHomeOrEnd && currentKind !== null && currentKind !== 'row') return null;

    if (key === 'Home') return 0;
    if (key === 'End') return kinds.length - 1;

    if (currentIndex < 0) return key === 'ArrowDown' ? 0 : kinds.length - 1;

    const delta = key === 'ArrowDown' ? 1 : -1;
    const raw = currentIndex + delta;

    if (loop) return (raw + kinds.length) % kinds.length;

    return raw >= 0 && raw < kinds.length ? raw : null;
}

/** Instead of Radix's typeahead. Null when a field has focus or the menu has no filter. */
export function filterRedirectIndex(kinds: MenuFocusKind[], currentIndex: number): number | null {
    if (currentIndex < 0 || kinds[currentIndex] !== 'row') return null;

    const filterIndex = kinds.indexOf('filter');

    return filterIndex === -1 ? null : filterIndex;
}
