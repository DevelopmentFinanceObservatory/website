import type { KeyboardEvent } from 'react';

import {
    filterRedirectIndex,
    isMenuFocusNavKey,
    nextMenuFocusIndex,
    type MenuFocusKind,
} from './menuFocusNav.ts';

const MENU_STOP_CANDIDATES = '[role="menuitem"], [role="menuitemcheckbox"], [data-menu-field]';

/** A disabled one takes no focus, so an arrow key passes over it to the next. */
const isMenuFocusStop = (element: Element): boolean =>
    element.getAttribute('aria-disabled') !== 'true' && !element.matches(':disabled');

const menuFocusKind = (stop: Element): MenuFocusKind => {
    const field = stop.getAttribute('data-menu-field');

    if (field === 'filter') return 'filter';

    return field ? 'field' : 'row';
};

/**
 * Makes a text field inside a Radix menu reachable: Radix's roving focus only cycles menuitem rows,
 * and its typeahead fires on any printable keydown, fighting a field the user is typing into. The
 * capture phase lets this replace both handlers instead of racing them. `loop` must match the
 * `loop` prop this Content or SubContent passes Radix.
 */
export const onMenuContentKeyDownCapture =
    ({ loop = false }: { loop?: boolean } = {}) =>
    (event: KeyboardEvent<HTMLElement>): void => {
        const container = event.currentTarget;

        // React bubbles a portalled submenu's keys through this menu too. The submenu has a
        // handler.
        if (!container.contains(event.target as Node | null)) return;

        const stops = Array.from(
            container.querySelectorAll<HTMLElement>(MENU_STOP_CANDIDATES),
        ).filter(isMenuFocusStop);

        if (stops.length === 0) return;

        const active = container.ownerDocument.activeElement;
        const currentIndex = stops.findIndex((stop) => stop === active);
        const kinds = stops.map(menuFocusKind);

        if (isMenuFocusNavKey(event.key)) {
            const nextIndex = nextMenuFocusIndex(kinds, currentIndex, event.key, { loop });

            if (nextIndex == null) return;

            event.preventDefault();
            event.stopPropagation();
            stops[nextIndex]?.focus();
            return;
        }

        const isModifierKey = event.ctrlKey || event.altKey || event.metaKey;

        if (isModifierKey || event.key.length !== 1) return;

        const filterIndex = filterRedirectIndex(kinds, currentIndex);

        if (filterIndex == null) return;

        // Moves focus to the filter and lets the keydown's default action proceed, so the typed
        // character lands there. stopPropagation keeps it from the row's MenuItemImpl handler and
        // Radix's typeahead.
        event.stopPropagation();

        const filter = stops[filterIndex] as HTMLInputElement;

        filter.focus();
        filter.setSelectionRange(filter.value.length, filter.value.length);
    };
