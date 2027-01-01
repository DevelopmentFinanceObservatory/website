import classNames from 'classnames';
import type { ButtonHTMLAttributes, ReactNode } from 'react';

import { Count } from './Count';
import { Chevron } from './Glyphs';
import styles from './parts.module.scss';

type FoldProps = {
    open: boolean;
    onToggle: () => void;
    controls: string;
    children: ReactNode;
    count?: number;
} & Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'onClick' | 'children'>;

export const Fold = ({
    open,
    onToggle,
    controls,
    children,
    count,
    className,
    ...rest
}: FoldProps) => (
    <button
        type="button"
        {...rest}
        className={classNames(styles.fold, className)}
        aria-expanded={open}
        aria-controls={controls}
        onClick={onToggle}
    >
        {children}
        {count !== undefined && <Count>{count}</Count>}
        <Chevron direction="down" />
    </button>
);
