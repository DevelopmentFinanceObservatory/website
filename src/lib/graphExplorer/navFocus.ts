/**
 * Focus after navigation. A focused link inside the old view unmounts and focus falls back to the
 * page, so each new view's heading takes it, and a screen reader reads it out.
 */

export type Focusable = { focus(options?: FocusOptions): void };

export type ViewRoot = { querySelector(selector: string): Focusable | null };

export type FocusPage = { readonly activeElement: unknown };

/** A view's title, or the marked text of a screen with none. Only focusable elements match. */
export const VIEW_HEADING = 'h1[tabindex="-1"], [data-view-heading]';

/** False while the view draws no heading, as when it loads, or when focus did not move. */
export const focusViewHeading = (root: ViewRoot, page: FocusPage): boolean => {
    const target = root.querySelector(VIEW_HEADING);
    if (target === null) return false;
    target.focus();
    return page.activeElement === target;
};

/** They move no focus and type nothing, such as the Ctrl that stops a screen reader's speech. */
const MODIFIER_KEYS: ReadonlySet<string> = new Set([
    'Shift',
    'Control',
    'Alt',
    'AltGraph',
    'Meta',
    'CapsLock',
    'Insert',
    'NumLock',
    'ScrollLock',
    'Fn',
    'FnLock',
    'Super',
    'Hyper',
    'OS',
]);

export type ReaderEvent = { readonly type: string; readonly key?: string };

/**
 * `arrive` owes a new view a focus, except the first of a page load. `pay` focuses the heading the
 * first time the view draws one, and returns whether the debt is still open. A view that draws at
 * once is focused wherever focus sat, the search box included, since the move itself is the
 * reader's input. A view that loads first is focused only if the reader does nothing meanwhile:
 * `input` drops the debt and returns true when an event is the reader taking over. A lone modifier
 * key is not, nor is the focus `pay` makes, nor the `focusin` the browser fires when the window
 * regains focus.
 */
export const navigationFocus = () => {
    let shown: string | null = null;
    let owed = false;
    let paying = false;
    let away = false;
    return {
        arrive(key: string) {
            if (shown !== null && key !== shown) owed = true;
            shown = key;
        },
        pay(root: ViewRoot, page: FocusPage): boolean {
            if (!owed) return false;
            paying = true;
            try {
                if (focusViewHeading(root, page)) owed = false;
            } finally {
                paying = false;
            }
            return owed;
        },
        input(event: ReaderEvent): boolean {
            if (event.type === 'blur') away = true;
            if (!owed || paying || event.type === 'blur') return false;
            if (event.type === 'focusin' && away) {
                away = false;
                return false;
            }
            away = false;
            if (event.type === 'keydown' && MODIFIER_KEYS.has(event.key ?? '')) return false;
            owed = false;
            return true;
        },
    };
};
