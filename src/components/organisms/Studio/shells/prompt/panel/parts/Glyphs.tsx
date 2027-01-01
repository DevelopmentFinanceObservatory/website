import classNames from 'classnames';

import styles from './parts.module.scss';

import Icon from '@/components/atoms/Icon/Icon';

export const Chevron = ({ direction }: { direction: 'down' | 'right' | 'left' }) => (
    <span
        aria-hidden="true"
        className={classNames(
            styles.chev,
            direction === 'left' && styles.chevLeft,
            direction === 'right' && styles.chevRight,
            direction === 'down' && styles.chevDown,
        )}
    >
        <Icon name="chevron-down" />
    </span>
);
