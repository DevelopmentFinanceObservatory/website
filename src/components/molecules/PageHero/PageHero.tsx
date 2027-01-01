import classNames from 'classnames';
import type { ReactNode } from 'react';

import styles from './PageHero.module.scss';

import WorldMap from '@/components/atoms/WorldMap/WorldMap';

export type PageHeroProps = {
    // Dark: charcoal with a stone box. Light: the page ground with a pale box and a hairline.
    tone: 'dark' | 'light';
    children: ReactNode;
    // Something outside the box, bottom-right (Visit Source, "last checked").
    aside?: ReactNode;
    // 'desktop': below desktop the page puts the aside inside the box itself.
    asideOn?: 'all' | 'desktop';
    // `boxFlush` drops the bottom padding, for tabs with a tongue on the box's edge.
    boxMinHeight?: number;
    boxFlush?: boolean;
    className?: string;
};

const PageHero = ({
    tone,
    children,
    aside,
    asideOn = 'all',
    boxMinHeight,
    boxFlush,
    className,
}: PageHeroProps) => (
    <div
        className={classNames(styles.hero, tone === 'dark' ? styles.dark : styles.light, className)}
        data-nav-dark={tone === 'dark' ? 'true' : undefined}
    >
        <WorldMap className={styles.mapBg} />
        {/* One reveal trigger: on phones the box's lowest rows would never enter the reveal
            band. */}
        <div
            className={classNames(styles.box, boxFlush && styles.boxFlush)}
            style={boxMinHeight ? { minHeight: `${boxMinHeight / 16}rem` } : undefined}
            data-reveal-group="trigger"
        >
            {children}
        </div>
        {aside && (
            <div className={classNames(styles.aside, asideOn === 'desktop' && styles.asideDesktop)}>
                {aside}
            </div>
        )}
    </div>
);

export default PageHero;
