'use client';

import classNames from 'classnames';

import styles from './FilterChips.module.scss';

export type FilterChipGroup<Id extends string> = { id: Id; label: string; color: string };

type FilterChipsProps<Id extends string> = {
    groups: readonly FilterChipGroup<Id>[];
    counts: Partial<Record<Id, number>>;
    // Empty is All.
    selected: readonly Id[];
    onChange: (next: Id[]) => void;
    // 'single' is for groups a card can belong to only one of, where stacking chips would widen the
    // list instead of narrowing it.
    mode?: 'multi' | 'single';
    // The light chip (Sources) or the dark one (Roadmap).
    allTone?: 'light' | 'dark';
    // rem(6) (Sources) or 2px (Roadmap).
    gap?: 'normal' | 'tight';
    className?: string;
};

const FilterChips = <Id extends string>({
    groups,
    counts,
    selected,
    onChange,
    mode = 'multi',
    allTone = 'light',
    gap = 'normal',
    className,
}: FilterChipsProps<Id>) => {
    const toggle = (id: Id) => {
        const on = selected.includes(id);

        if (mode === 'single') {
            onChange(on ? [] : [id]);

            return;
        }

        onChange(on ? selected.filter((g) => g !== id) : [...selected, id]);
    };

    return (
        <div className={classNames(styles.chips, gap === 'tight' && styles.chipsTight, className)}>
            <button
                type="button"
                className={classNames(
                    styles.chip,
                    allTone === 'dark' && styles.chipDark,
                    selected.length === 0 && styles.chipActive,
                )}
                aria-pressed={selected.length === 0}
                onClick={() => onChange([])}
            >
                All
            </button>
            {groups.map((g) => (
                <button
                    key={g.id}
                    type="button"
                    className={classNames(
                        styles.chip,
                        selected.includes(g.id) && styles.chipActive,
                    )}
                    style={{ '--chip': g.color } as React.CSSProperties}
                    aria-pressed={selected.includes(g.id)}
                    onClick={() => toggle(g.id)}
                >
                    {g.label}
                    <sup className={styles.chipCount}>{counts[g.id] ?? 0}</sup>
                </button>
            ))}
        </div>
    );
};

export default FilterChips;
