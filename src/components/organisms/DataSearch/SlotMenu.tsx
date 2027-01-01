'use client';

import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import classNames from 'classnames';
import { createContext, useId, useState } from 'react';

import styles from './DataSearch.module.scss';

import Icon from '@/components/atoms/Icon/Icon';
import { onMenuContentKeyDownCapture } from '@/lib/search/menuContentKeys';
import { optionFilterCount } from '@/lib/search/pickerState';

/** The unexported ENTRY_FOCUS event of `@radix-ui/react-roving-focus`. It fires whenever the
 *  content node itself gets focus, including on every pointer-leave during a scroll.
 *  `preventDefault()` cancels Radix's default of focusing the first row, so the filter can take
 *  it. */
const ENTRY_FOCUS_EVENT = 'rovingFocusGroup.onEntryFocus';

/** A ref callback, since SubContent's prop type omits `onEntryFocus`, so it runs ahead of Radix's
 *  roving-focus effect. `handled` limits it to the first entry focus per mount (the keyboard open):
 *  a scroll's pointer-leave fires the same event and would put focus back on the filter at every
 *  step. */
const menuEntryFocusRef = (node: HTMLElement | null): (() => void) | undefined => {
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

/** Focuses the menu itself, on none of its rows: Enter then chooses nothing, and the next arrow key
 *  goes to the first row, or to the last for ArrowUp. */
export const focusMenuItself = (menu: HTMLElement): void => {
    const stay = (event: Event) => event.preventDefault();

    menu.addEventListener(ENTRY_FOCUS_EVENT, stay);
    menu.focus({ preventScroll: true });
    menu.removeEventListener(ENTRY_FOCUS_EVENT, stay);
};

/** Stops a printable character typed into a menu field from also reaching Radix's typeahead, which
 *  would move focus to a matching row. Escape, Enter and the arrow keys still propagate. */
export const stopMenuFieldTypeahead = (event: React.KeyboardEvent<HTMLElement>): void => {
    const isModifierKey = event.ctrlKey || event.altKey || event.metaKey;
    const isCharacterKey = event.key.length === 1;

    if (!isModifierKey && isCharacterKey) {
        event.stopPropagation();
    }
};

/** One popover shell for every editable slot in the sentence. `marked` flags a slot that still
 *  needs a decision. `open` makes the menu controlled, so something outside the trigger can open
 *  it. `anchor` lets a fact's Change scroll to the trigger first. A token with nothing to pick
 *  passes `about` with no children. */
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
                {/* A span, since a button is an atomic inline-block with a UA `text-align: center`,
                    and long phrases would stop wrapping mid-text. */}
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

/** What a row hands its trailing info note: whether Radix highlights the row with its submenu, if
 *  any, closed, and the id the row's `aria-describedby` names. The note calls `onDescribed` once it
 *  holds text, so the row only points at a note that exists. */
export const OptionRowInfo = createContext<{
    highlighted: boolean;
    descriptionId: string;
    onDescribed: (described: boolean) => void;
} | null>(null);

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
    // Replaces the check gutter with a direction glyph, since a level-scoped menu's row
    // (`SlotOption.relation`) moves the bound value and toggles nothing.
    direction?: 'up' | 'down';
    muted?: boolean;
    pinned?: boolean;
    // A multi-select row, whose list posts the whole checked set through Apply, exposes `checked`
    // as `aria-checked`. Without `toggle`, a `checked` row is a single pick and has `aria-current`.
    toggle?: boolean;
    // Overrides `aria-current` for a non-toggle row, and defaults to `checked`. A caller whose
    // `checked` set can hold several rows in one menu passes it so that only one reads as current.
    current?: boolean;
    meta?: string | null;
    detail?: string | null;
    // It reads `OptionRowInfo`, and its text becomes the row's description.
    info?: React.ReactNode;
    'data-highlighted'?: string;
    'data-state'?: string;
    children: React.ReactNode;
} & React.ButtonHTMLAttributes<HTMLButtonElement>) => {
    const descriptionId = useId();
    const [described, setDescribed] = useState(false);
    // A submenu row opens its submenu where the note would sit, so its note waits for the icon's
    // hover once that is open.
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

/** `data-menu-field="filter"` marks it as the keyboard mechanism's stop and focus target. It is a
 *  plain attribute, since the ref-based hooks above apply inside a Radix menu only. */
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

export const NoFilterMatch = () => <p className={styles.slotNote}>No match — clear the filter.</p>;
