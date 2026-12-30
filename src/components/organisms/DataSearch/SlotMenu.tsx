'use client';

import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import classNames from 'classnames';
import { createContext, useId, useState } from 'react';

import styles from './DataSearch.module.scss';

import Icon from '@/components/atoms/Icon/Icon';
import { onMenuContentKeyDownCapture } from '@/lib/search/menuContentKeys';
import { optionFilterCount } from '@/lib/search/pickerState';

/** @radix-ui/react-roving-focus's own unexported ENTRY_FOCUS event, fired
 *  whenever the content node itself (not a row) gets focus, including on
 *  every pointer-leave during a scroll, not just the keyboard open.
 *  preventDefault() here cancels Radix's default of focusing the first row
 *  so the filter can take it instead. */
const ENTRY_FOCUS_EVENT = 'rovingFocusGroup.onEntryFocus';

/** Attached as a ref callback (SubContent's prop type omits onEntryFocus)
 *  so it runs ahead of Radix's own roving-focus effect. `handled` limits
 *  this to the first entry focus per mount (the keyboard open), since a
 *  scroll's pointer-leave re-fires the same event and would otherwise
 *  re-focus the filter on every step. */
export const menuEntryFocusRef = (node: HTMLElement | null): (() => void) | undefined => {
    if (!node) return undefined;

    let handled = false;

    const onEntryFocus = (event: Event) => {
        if (handled) return;

        handled = true;

        const filter = node.querySelector<HTMLElement>('[data-menu-field="filter"]');

        if (!filter) return;

        event.preventDefault();
        filter.focus();
    };

    node.addEventListener(ENTRY_FOCUS_EVENT, onEntryFocus);

    return () => node.removeEventListener(ENTRY_FOCUS_EVENT, onEntryFocus);
};

/** Focuses the menu itself, on none of its rows: Enter then chooses nothing, and
 *  the next arrow key goes to the first row, or to the last for ArrowUp. */
export const focusMenuItself = (menu: HTMLElement): void => {
    const stay = (event: Event) => event.preventDefault();

    menu.addEventListener(ENTRY_FOCUS_EVENT, stay);
    menu.focus({ preventScroll: true });
    menu.removeEventListener(ENTRY_FOCUS_EVENT, stay);
};

/** Stops a printable character typed into a menu field (a filter box, or
 *  Space on a field's button) from also reaching Radix's typeahead, which
 *  would yank focus to a matching row. Escape, Enter, and the arrow keys
 *  still propagate normally. */
export const stopMenuFieldTypeahead = (event: React.KeyboardEvent<HTMLElement>): void => {
    const isModifierKey = event.ctrlKey || event.altKey || event.metaKey;
    const isCharacterKey = event.key.length === 1;

    if (!isModifierKey && isCharacterKey) {
        event.stopPropagation();
    }
};

/** One popover shell for every editable slot in the sentence. `marked` flags
 *  a slot that still needs a decision (an ambiguous wording), with the same
 *  interaction and a distinct resting style. `ariaLabel`
 *  names the trigger, and the menu takes its name from the trigger. Passing
 *  `open` makes the menu controlled, so something outside the trigger (a
 *  departure's action) can open it; `onOpenChange` then reports every
 *  request to open or close. `anchor` (see `tokenAnchor`) marks the
 *  trigger so a fact's Change can scroll to it before opening the menu. `about` heads the panel, above
 *  the options. A token with nothing to pick passes it with no children. */
export const SlotMenu = ({
    label,
    title,
    marked,
    ariaLabel,
    open,
    onOpenChange,
    anchor,
    about,
    children,
}: {
    label: string;
    title: string;
    marked?: boolean;
    ariaLabel: string;
    open?: boolean;
    onOpenChange?: (open: boolean) => void;
    anchor?: string;
    about?: React.ReactNode;
    children?: React.ReactNode;
}) => {
    return (
        <DropdownMenu.Root modal={false} open={open} onOpenChange={onOpenChange}>
            <DropdownMenu.Trigger asChild>
                {/* A span, not a button: buttons are atomic inline-blocks (with a
                    UA text-align:center) and long phrases stop wrapping mid-text. */}
                <span
                    role="button"
                    tabIndex={0}
                    aria-label={ariaLabel}
                    className={classNames(
                        styles.slot,
                        marked && styles.slotMarked,
                        anchor && styles.menuAnchor,
                    )}
                    data-menu-anchor={anchor}
                >
                    {label}
                </span>
            </DropdownMenu.Trigger>
            <DropdownMenu.Portal>
                <DropdownMenu.Content
                    ref={menuEntryFocusRef}
                    className={styles.slotMenu}
                    align="start"
                    sideOffset={2}
                    collisionPadding={16}
                    loop
                    onKeyDownCapture={onMenuContentKeyDownCapture({ loop: true })}
                >
                    <p className={styles.slotMenuTitle}>{title}</p>
                    <div className={styles.slotMenuSplit}>
                        <div className={styles.slotMenuScroll}>
                            {about}
                            {children}
                        </div>
                    </div>
                </DropdownMenu.Content>
            </DropdownMenu.Portal>
        </DropdownMenu.Root>
    );
};

/** What a row hands its trailing info note: whether
 *  Radix highlights the row, which it does on keyboard focus and pointer
 *  hover alike, with its submenu (if any) closed, and the id the row's aria-describedby names. The note calls
 *  `onDescribed` once it holds text, so the row only points at a note that
 *  exists. */
export const OptionRowInfo = createContext<{
    highlighted: boolean;
    descriptionId: string;
    onDescribed: (described: boolean) => void;
} | null>(null);

/**
 * Custom popup row: options carry a check gutter, submenu triggers a small
 * right arrow. Radix drives it via asChild. In React 19 the incoming ref
 * rides the props spread, as does Radix's `data-highlighted`.
 */
export const OptionRow = ({
    checked,
    arrow,
    direction,
    muted,
    pinned,
    toggle,
    current,
    meta,
    detail,
    info,
    children,
    role,
    ...rest
}: {
    checked?: boolean;
    arrow?: boolean;
    // A level-scoped menu's way up/down (SlotOption.relation): overrides the
    // check gutter with a plain direction glyph instead of a checkmark,
    // since this row moves the bound value rather than toggling it.
    direction?: 'up' | 'down';
    // A confirmed-no-data option (optionCoverage's 'probed-zero'): stays in
    // the list, ranked last, read as dimmer than a resting row rather than
    // removed — still selectable, e.g. when it is the current pick.
    muted?: boolean;
    pinned?: boolean;
    // A real multi-select toggle row (its list posts the whole checked set
    // through the Apply in the menu's foot): exposes `checked` to assistive
    // tech as role="menuitemcheckbox"/aria-checked, or `role` outside a menu (the
    // download dialog's "checkbox"). Omitted, a `checked` row is an
    // immediate single pick — the current value whether or not it's also
    // `pinned` — which carries aria-current instead. The two never overlap
    // in this file's menus.
    toggle?: boolean;
    // Overrides aria-current for a non-toggle row; defaults to `checked`.
    // A caller whose `checked` set can hold more than one row in the same
    // menu (e.g. a hoisted shared entity bound to several places) passes
    // this explicitly so only one row reads as current.
    current?: boolean;
    // Quiet trailing note: a slot option's download rows ("425 rows"), or
    // an entity option's data footprint ("40 obs").
    meta?: string | null;
    // A second line under the label that wraps within the row (a source's
    // publisher and origin), where a trailing meta would crowd the label out.
    detail?: string | null;
    // Trailing info affordance (a source's description), after the meta. It
    // reads OptionRowInfo, and its text becomes the row's description.
    info?: React.ReactNode;
    // Set by a Radix item while the row is highlighted, and by a submenu
    // trigger to "open" while its submenu is.
    'data-highlighted'?: string;
    'data-state'?: string;
    children: React.ReactNode;
} & React.ButtonHTMLAttributes<HTMLButtonElement>) => {
    const descriptionId = useId();
    const [described, setDescribed] = useState(false);
    // A submenu row opens its submenu on hover, right where the note would
    // sit, so its note waits for the icon's own hover once that is open.
    const highlighted = rest['data-highlighted'] !== undefined && rest['data-state'] !== 'open';

    return (
        <button
            type="button"
            role={toggle ? (role ?? 'menuitemcheckbox') : role}
            aria-checked={toggle ? !!checked : undefined}
            aria-current={!toggle && (current ?? checked) ? 'true' : undefined}
            aria-describedby={described ? descriptionId : undefined}
            className={classNames(
                styles.slotOption,
                arrow && styles.slotOptionSub,
                checked && styles.slotOptionChecked,
                muted && styles.slotOptionMuted,
                pinned && styles.slotOptionPinned,
            )}
            {...rest}
        >
            {/* Gutter only where a current pick or a direction exists. Add
                Criteria rows are unbound by definition, so they skip it
                entirely. */}
            {!arrow && (checked !== undefined || direction) && (
                <span className={styles.optionCheck} aria-hidden="true">
                    {direction === 'up' && '↑'}
                    {direction === 'down' && '↓'}
                    {!direction && checked && <Icon name="check" />}
                </span>
            )}
            {detail ? (
                <span className={styles.optionText}>
                    <span className={styles.optionLabel}>{children}</span>
                    <span className={styles.optionDetail}>{detail}</span>
                </span>
            ) : (
                <span className={styles.optionLabel}>{children}</span>
            )}
            {meta && <span className={styles.optionMeta}>{meta}</span>}
            {info && (
                <OptionRowInfo value={{ highlighted, descriptionId, onDescribed: setDescribed }}>
                    {info}
                </OptionRowInfo>
            )}
            {arrow && <Icon name="arrow-small" className={styles.rowArrow} />}
        </button>
    );
};

/** Shared by every filterable list, gated behind pickerState.ts's length
 *  threshold. data-menu-field="filter" marks it as the keyboard mechanism's
 *  stop and focus target, a plain attribute since the ref-based hooks above apply
 *  inside a Radix menu only. */
export const OptionFilterInput = ({
    value,
    onChange,
    label,
}: {
    value: string;
    onChange: (value: string) => void;
    label: string;
}) => (
    <input
        className={styles.slotInput}
        data-menu-field="filter"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={stopMenuFieldTypeahead}
        placeholder={`${label}…`}
        aria-label={label}
        autoComplete="off"
    />
);

/** A menu list's filter box, pinned to the top of its menu's scroll region
 *  (.slotMenuScroll)
 *  so it stays in reach down a long list. Under it, once the list has
 *  loaded, how many of the list's `total` options the filter leaves
 *  `shown`. */
export const OptionFilterBar = ({
    count,
    children,
}: {
    count: { shown: number; total: number } | null;
    children: React.ReactNode;
}) => (
    <div className={styles.optionFilter}>
        {children}
        {count && (
            <p className={styles.optionFilterCount} aria-live="polite">
                {optionFilterCount(count.shown, count.total)}
            </p>
        )}
    </div>
);

/** The empty-filter-result note shared by the same filterable lists. */
export const NoFilterMatch = () => <p className={styles.slotNote}>No match — clear the filter.</p>;
