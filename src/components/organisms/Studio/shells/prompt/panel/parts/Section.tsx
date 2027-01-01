import classNames from 'classnames';
import { type ReactNode, useId } from 'react';

import { Count } from './Count';
import styles from './parts.module.scss';

type SectionProps = {
    label?: ReactNode;
    count?: number | string | null;
    action?: ReactNode;
    foot?: boolean;
    className?: string;
    children?: ReactNode;
} & Omit<React.HTMLAttributes<HTMLElement>, 'children'>;

export const Section = ({
    label,
    count,
    action,
    foot = false,
    className,
    children,
    ...rest
}: SectionProps) => {
    const id = useId();

    return (
        <section
            aria-labelledby={label ? id : undefined}
            className={classNames(styles.section, foot && styles.foot, className)}
            {...rest}
        >
            {label && (
                <div className={styles.head}>
                    <h3 id={id} className={styles.label}>
                        {label}
                        {count !== undefined && count !== null && count !== '' && (
                            <Count>{count}</Count>
                        )}
                    </h3>
                    {action}
                </div>
            )}
            {children}
        </section>
    );
};
