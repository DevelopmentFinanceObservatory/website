import type { ReactNode } from 'react';

import styles from './parts.module.scss';

/**
 * A hidden space keeps the count apart from the words before it in the accessible name (`Cards 5`,
 * not `Cards5`).
 */
export const Count = ({ children }: { children: ReactNode }) => (
    <span className={styles.count}>
        <span className={styles.vh}> </span>
        {children}
    </span>
);
