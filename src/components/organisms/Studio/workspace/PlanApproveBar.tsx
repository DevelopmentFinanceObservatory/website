'use client';

import classNames from 'classnames';

import styles from './PlanApproveBar.module.scss';

import Button from '@/components/atoms/Button/Button';

export const PlanApproveBar = ({
    busy,
    onApprove,
    onCancel,
    className,
}: {
    busy: boolean;
    onApprove?: () => void;
    onCancel?: () => void;
    className?: string;
}) => (
    <div className={classNames(styles.bar, className)}>
        <p className={styles.label}>{busy ? 'Updating the plan…' : 'Start building?'}</p>
        <div className={styles.actions}>
            <Button variant="plain" onClick={onCancel} disabled={busy}>
                Cancel
            </Button>
            <Button variant="dark" onClick={onApprove} disabled={busy}>
                Approve
            </Button>
        </div>
    </div>
);
