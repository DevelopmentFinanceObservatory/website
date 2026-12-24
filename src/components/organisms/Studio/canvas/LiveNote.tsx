import classNames from 'classnames';

import styles from './LiveNote.module.scss';

import { isLiveCanvas, type LiveCanvas, liveNote } from '@/lib/studio/liveCards';

/** A line on how current what the page shows is, beside the live dot. */
export const CanvasNote = ({ children, className }: { children: string; className?: string }) => (
    <span className={classNames(styles.note, className)} data-live-note="">
        <span className={styles.dot} aria-hidden="true" />
        {children}
    </span>
);

/**
 * The one line a live canvas carries: its data is current or may not be the
 * latest, how recent it is when `dataThrough` is given, and its titles and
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
        <CanvasNote className={className}>{liveNote(live, dataThrough)}</CanvasNote>
    ) : null;

export default LiveNote;
