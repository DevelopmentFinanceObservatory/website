import classNames from 'classnames';

import styles from './LiveNote.module.scss';

import { isLiveCanvas, isStaleCanvas, type LiveCanvas, liveNote } from '@/lib/studio/liveCards';

/** The dot beside a line on how current data is: green, or the caution yellow for data that may not
 *  be the latest. */
export const LiveDot = ({ stale }: { stale: boolean }) => (
    <span className={classNames(styles.dot, stale && styles.dotStale)} aria-hidden="true" />
);

/** A line on how current what the page shows is, beside its dot. */
export const CanvasNote = ({
    children,
    stale,
    className,
}: {
    children: string;
    stale: boolean;
    className?: string;
}) => (
    <span className={classNames(styles.note, className)} data-live-note="">
        <LiveDot stale={stale} />
        {children}
    </span>
);

/**
 * The one line a live canvas carries: its data is live, or may not be the
 * latest when that is so of every card, how recent it is when `dataThrough` is given, and its titles and
 * notes were written on the day the share was made (`liveNote`). Shown once
 * per canvas, in the tools row of `/s/[id]` and on a strip under the embed.
 * Nothing for a snapshot (`live` undefined) or a canvas with no data card.
 */
const LiveNote = ({
    live,
    dataThrough,
    className,
}: {
    live: LiveCanvas | undefined;
    dataThrough?: string | null;
    className?: string;
}) =>
    isLiveCanvas(live) ? (
        <CanvasNote stale={isStaleCanvas(live)} className={className}>
            {liveNote(live, dataThrough)}
        </CanvasNote>
    ) : null;

export default LiveNote;
