import classNames from 'classnames';
import type { MouseEvent, ReactNode } from 'react';

import styles from './EntryCard.module.scss';

import { opensElsewhere } from '@/utils/opensElsewhere';

type EntryCardProps = {
    title: ReactNode;
    // Render the title as a heading of this level (a span by default). Not
    // for clickable cards: a button may hold only phrasing content.
    titleAs?: 'span' | 'h2' | 'h3' | 'h4';
    // Right of the title ("Expected: Q3 2026", a vote button, a status chip).
    meta?: ReactNode;
    children: ReactNode;
    // The air between the head row and the text, and the card's vertical
    // padding (rem-less px @16; rem(12) / rem(30) by default).
    headGap?: number;
    padY?: number;
    // Rounded corners (the source pages) or square (roadmap, status).
    rounded?: boolean;
    // A clickable card (opens a panel).
    onClick?: () => void;
    // A card that is a link: the title links to `href` and the whole card
    // takes the click. With `onClick`, a plain click runs it in place of the
    // navigation, and a click that opens a new tab follows the link.
    href?: string;
    // Under the text, above the card's link, so links here keep their own
    // clicks (a card's category chips).
    footer?: ReactNode;
    className?: string;
};

/**
 * A white entry card: bold title (with something on the right), then a
 * light paragraph — the transformation log, the version timeline, the
 * roadmap items and incident cards all wear it.
 */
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
    // Inside a button only phrasing content is valid — plain cards may hold
    // blocks (a facts list), so their wrappers are divs.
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
