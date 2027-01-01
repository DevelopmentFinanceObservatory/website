'use client';

import classNames from 'classnames';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

import styles from './SourceSearch.module.scss';

import Button from '@/components/atoms/Button/Button';
import Icon from '@/components/atoms/Icon/Icon';
import { escapeAction, stepActive } from '@/lib/graphExplorer/search';
import type { PublisherOption } from '@/lib/sources/search';

type SourceSearchProps = {
    value: string;
    onChange: (value: string) => void;
    options: readonly PublisherOption[];
    selected: readonly string[];
    onToggle: (name: string) => void;
    onClearSelected: () => void;
};

/** The list renders into the document body, because the hero clips its overflow and would cut the
 *  list at its bottom edge. A page scroll closes it, since a fixed list over a moving page would
 *  slide across the header. */
const SourceSearch = ({
    value,
    onChange,
    options,
    selected,
    onToggle,
    onClearSelected,
}: SourceSearchProps) => {
    const [open, setOpen] = useState(false);
    const [active, setActive] = useState(-1);
    // Set when the arrow keys move the active row, so only they scroll the list.
    const stepped = useRef(false);
    const id = useId();
    const listId = `${id}-publishers`;
    const shown = open && options.length > 0;
    const fieldRef = useRef<HTMLLabelElement>(null);
    const inputRef = useRef<HTMLInputElement>(null);
    const listRef = useRef<HTMLUListElement>(null);
    const [place, setPlace] = useState<{ top: number; left: number; width: number } | null>(null);

    // Keeps the current place when the field has not moved, so that a measure without movement does
    // not re-render.
    const measure = useCallback(() => {
        const rect = fieldRef.current?.getBoundingClientRect();

        if (!rect) {
            return;
        }

        const next = { top: rect.bottom + 2, left: rect.left, width: rect.width };

        setPlace((current) =>
            current?.top === next.top && current.left === next.left && current.width === next.width
                ? current
                : next,
        );
    }, []);

    const openList = () => {
        measure();
        setOpen(true);
    };

    useEffect(() => {
        if (!shown) {
            return;
        }

        const field = fieldRef.current;

        // A scroll anywhere but in the list moves the field, so it closes the list.
        const onScroll = (event: Event) => {
            if (!(event.target instanceof Node && listRef.current?.contains(event.target))) {
                setOpen(false);
                setActive(-1);
            }
        };

        // The controls rise into place with a CSS reveal animation (data-reveal), and a field
        // focused during it moves until the animation ends.
        const onAnimationEnd = (event: AnimationEvent) => {
            if (event.target instanceof Node && field && event.target.contains(field)) {
                measure();
            }
        };

        const resizes = new ResizeObserver(measure);

        if (field) {
            resizes.observe(field);
        }

        window.addEventListener('scroll', onScroll, { capture: true, passive: true });
        window.addEventListener('resize', measure);
        document.addEventListener('animationend', onAnimationEnd);

        return () => {
            window.removeEventListener('scroll', onScroll, { capture: true });
            window.removeEventListener('resize', measure);
            document.removeEventListener('animationend', onAnimationEnd);
            resizes.disconnect();
        };
    }, [shown, measure]);

    const pick = (option: PublisherOption) => {
        onToggle(option.label);
        onChange('');
        setActive(-1);
        inputRef.current?.focus();
    };

    const onKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
        // Keys pressed while an input method composes text (Enter commits it, arrows pick a
        // candidate) belong to the composition.
        if (event.nativeEvent.isComposing) {
            return;
        }

        const count = options.length;

        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            openList();

            if (count === 0) {
                return;
            }

            stepped.current = true;
            setActive((current) => stepActive(current, event.key === 'ArrowDown' ? 1 : -1, count));

            return;
        }

        // A pick toggles a filter, so Enter leaves the first row alone when no row is highlighted.
        if (event.key === 'Enter') {
            const option = shown && active >= 0 ? options[active] : undefined;

            if (option) {
                event.preventDefault();
                pick(option);
            }

            return;
        }

        if (event.key === 'Escape') {
            event.preventDefault();

            if (escapeAction(shown) === 'close') {
                setOpen(false);
            } else {
                onChange('');
            }

            setActive(-1);
        }
    };

    useEffect(() => {
        if (!stepped.current) {
            return;
        }

        stepped.current = false;

        if (active >= 0) {
            document.getElementById(`${id}-${active}`)?.scrollIntoView({ block: 'nearest' });
        }
    }, [active, id]);

    return (
        <div className={styles.search}>
            <label ref={fieldRef} className={classNames(styles.field, shown && styles.fieldOpen)}>
                <Icon name="search" className={styles.icon} />
                <input
                    ref={inputRef}
                    type="text"
                    className={styles.input}
                    role="combobox"
                    aria-label="Search and select sources"
                    aria-autocomplete="list"
                    aria-expanded={shown}
                    aria-controls={listId}
                    aria-activedescendant={shown && active >= 0 ? `${id}-${active}` : undefined}
                    placeholder={
                        selected.length > 0
                            ? `${selected.length} ${selected.length === 1 ? 'publisher' : 'publishers'} selected`
                            : 'Search and select sources...'
                    }
                    autoComplete="off"
                    spellCheck={false}
                    value={value}
                    onChange={(event) => {
                        onChange(event.target.value);
                        openList();
                        setActive(-1);
                    }}
                    onFocus={openList}
                    onBlur={() => {
                        setOpen(false);
                        setActive(-1);
                    }}
                    onKeyDown={onKeyDown}
                />
                {(value !== '' || selected.length > 0) && (
                    <Button
                        variant="plain"
                        icon="closer"
                        className={styles.clear}
                        aria-label="Clear the search"
                        // Keeps focus in the field, so the list stays open after.
                        onMouseDown={(event) => event.preventDefault()}
                        onClick={() => {
                            // The picks clear first. Their write pushes a history entry, and the
                            // text's write then replaces it, so Back restores the text together
                            // with the picks.
                            onClearSelected();
                            onChange('');
                            setActive(-1);
                            inputRef.current?.focus();
                        }}
                    />
                )}
            </label>
            {shown &&
                place &&
                createPortal(
                    <ul
                        ref={listRef}
                        id={listId}
                        role="listbox"
                        aria-label="Publishers"
                        aria-multiselectable="true"
                        className={styles.list}
                        style={place}
                        // Some browsers would focus a pressed row or the list's scrollbar, and the
                        // blur would close the list first.
                        onMouseDown={(event) => event.preventDefault()}
                    >
                        {options.map((option, index) => {
                            const picked = selected.includes(option.label);

                            return (
                                <li
                                    key={option.label}
                                    id={`${id}-${index}`}
                                    role="option"
                                    aria-selected={picked}
                                    className={classNames(
                                        styles.option,
                                        picked && styles.optionPicked,
                                        index === active && styles.optionActive,
                                    )}
                                    onClick={() => pick(option)}
                                    onMouseMove={() => setActive(index)}
                                >
                                    <span className={styles.name}>
                                        <span className={styles.mark} aria-hidden="true">
                                            {picked && (
                                                <Icon name="check" className={styles.markIcon} />
                                            )}
                                        </span>
                                        {option.label}
                                    </span>
                                    <span className={styles.count}>{option.count}</span>
                                </li>
                            );
                        })}
                    </ul>,
                    document.body,
                )}
        </div>
    );
};

export default SourceSearch;
