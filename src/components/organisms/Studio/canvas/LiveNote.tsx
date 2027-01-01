import classNames from 'classnames';

import styles from './LiveNote.module.scss';

import { isLiveCanvas, isStaleCanvas, type LiveCanvas, liveNote } from '@/lib/studio/liveCards';

export const LiveDot = ({ stale }: { stale: boolean }) => (
    <span className={classNames(styles.dot, stale && styles.dotStale)} aria-hidden="true" />
);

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

/** The one line a live canvas shows on how current its data is, which also says that its titles and
 *  notes were written on the day the share was made. Nothing for a snapshot (`live` undefined) or a
 *  canvas with no data card. */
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
