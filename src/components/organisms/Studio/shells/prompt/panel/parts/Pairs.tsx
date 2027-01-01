import classNames from 'classnames';
import type { ReactNode } from 'react';

import styles from './parts.module.scss';

export type PairRow = {
    key: string;
    label: string;
    /** The row is left out when this is null, empty or an empty list. */
    value: ReactNode;
    action?: ReactNode;
    below?: ReactNode;
};

// A label with more characters than this goes above its value, at the row's full width.
const STACK_AFTER = 14;

const present = (value: ReactNode): boolean =>
    value !== null &&
    value !== undefined &&
    value !== false &&
    value !== '' &&
    !(Array.isArray(value) && value.length === 0);

export const Pairs = ({ rows, className }: { rows: PairRow[]; className?: string }) => {
    const shown = rows.filter((row) => present(row.value));

    if (shown.length === 0) return null;

    return (
        <dl className={classNames(styles.pairs, className)}>
            {shown.map((row) => (
                <div
                    key={row.key}
                    className={styles.pair}
                    data-sp-row={row.key}
                    data-stacked={row.label.length > STACK_AFTER || undefined}
                >
                    <dt className={styles.pairLabel}>{row.label}</dt>
                    <dd className={styles.pairValue}>
                        {row.action && <span className={styles.pairAction}>{row.action}</span>}
                        {row.value}
                    </dd>
                    {row.below && <dd className={styles.pairBelow}>{row.below}</dd>}
                </div>
            ))}
        </dl>
    );
};
