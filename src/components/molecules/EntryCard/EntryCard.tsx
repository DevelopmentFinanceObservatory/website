import classNames from 'classnames';
import type { MouseEvent, ReactNode } from 'react';

import styles from './EntryCard.module.scss';

import { opensElsewhere } from '@/utils/opensElsewhere';

type EntryCardProps = {
    title: ReactNode;
    // Not for clickable cards: a button may contain only phrasing content.
    titleAs?: 'span' | 'h2' | 'h3' | 'h4';
    // Right of the title ("Expected: Q3 2026", a vote button, a status chip).
    meta?: ReactNode;
    children: ReactNode;
    // Px at a 16 px root, rem(12) / rem(30) by default.
    headGap?: number;
    padY?: number;
    rounded?: boolean;
    onClick?: () => void;
    // With `onClick`, a plain click runs it in place of the navigation, and a click that opens a
    // new tab follows the link.
    href?: string;
    // Under the text, above the card's link, so links here keep their clicks.
    footer?: ReactNode;
    className?: string;
};

const EntryCard = ({
    title,
    titleAs: Title = 'span',
    meta,
    children,
    headGap,
    padY,
    rounded,
    onClick,
    href,
    footer,
    className,
}: EntryCardProps) => {
    const asButton = onClick !== undefined && href === undefined;
    // Inside a button only phrasing content is valid.
    const Wrap = asButton ? 'span' : 'div';
    const follow = (event: MouseEvent<HTMLAnchorElement>) => {
        if (onClick && !opensElsewhere(event)) {
            event.preventDefault();
            onClick();
        }
    };
    const body = (
        <>
            <Wrap
                className={styles.head}
                style={headGap ? { marginBottom: `${headGap / 16}rem` } : undefined}
            >
                <Title className={styles.title}>
                    {href === undefined ? (
                        title
                    ) : (
                        <a href={href} className={styles.link} onClick={follow}>
                            {title}
                        </a>
                    )}
                </Title>
                {meta}
            </Wrap>
            <Wrap className={styles.text}>{children}</Wrap>
            {footer && <div className={styles.footer}>{footer}</div>}
        </>
    );
    const cls = classNames(
        styles.card,
        rounded && styles.rounded,
        (onClick || href) && styles.clickable,
        href && styles.linked,
        className,
    );

    const style = padY ? { paddingBlock: `${padY / 16}rem` } : undefined;

    return asButton ? (
        <button type="button" className={cls} style={style} onClick={onClick}>
            {body}
        </button>
    ) : (
        <div className={cls} style={style}>
            {body}
        </div>
    );
};

export default EntryCard;
