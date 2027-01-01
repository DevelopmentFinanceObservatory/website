import classNames from 'classnames';
import type { ButtonHTMLAttributes } from 'react';

import styles from './parts.module.scss';
import { useConfirm } from './useConfirm';

import Icon, { type IconProps } from '@/components/atoms/Icon/Icon';

type IconActionProps = {
    icon: IconProps['name'];
    label: string;
    /** What it acts on, such as the card's title. It joins the accessible name. */
    subject?: string;
    /** A result of `false`, or a rejection, is a failure. */
    onAction: () => unknown;
    doneLabel?: string;
    failLabel?: string;
    wide?: boolean;
    /**
     * A shorter word the wide form shows in place of the label, which stays the accessible name.
     */
    text?: string;
} & Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'onClick' | 'children'>;

export const IconAction = ({
    icon,
    label,
    subject,
    onAction,
    doneLabel,
    failLabel,
    wide = false,
    text,
    className,
    ...rest
}: IconActionProps) => {
    const { outcome, run } = useConfirm();
    const failed = failLabel ?? `${label} failed`;
    const words =
        outcome === 'failed' ? failed : outcome === 'done' && doneLabel ? doneLabel : label;

    return (
        <button
            type="button"
            {...rest}
            className={classNames(styles.act, wide && styles.actWide, className)}
            aria-label={subject ? `${words}: ${subject}` : words}
            title={wide ? undefined : words}
            data-done={outcome === 'done' || undefined}
            data-failed={outcome === 'failed' || undefined}
            onClick={() => void run(onAction, { done: doneLabel, failed })}
        >
            <Icon name={outcome === 'done' ? 'check' : outcome === 'failed' ? 'closer' : icon} />
            {wide && (
                <span>{outcome === 'failed' ? (text ? 'Failed' : failed) : (text ?? label)}</span>
            )}
        </button>
    );
};
