import classNames from 'classnames';
import { useState } from 'react';

import styles from './ComingOutline.module.scss';
import { type ComingType, DRAWING, ghostLabel, lateMs } from './comingGhosts';
import type { Rect } from './layout';
import { BARS, TREND } from './sketch';
import type { GhostSlot } from './useSlots';

// The rules are drawn in a box of 100 by 100 that stretches to the outline, so
// their strokes keep their width.
const RULES = 'M0 0.5H100M0 50H100M0 99.5H100';
const MARKS = 'M0.5 0V100M50 0V100M99.5 0V100';
const ROWS = 'M0 0.5H100M0 25H100M0 50H100M0 75H100M0 99.5H100';

// Starts a sketch's breath where the page's one clock has got to, so every
// outline on the board breathes in step, whenever it came.
const inStep = (sketch: HTMLElement | null) => {
    sketch?.style.setProperty('--clock', `${-performance.now()}ms`);
};

const Rules = ({ d }: { d: string }) => (
    <svg viewBox="0 0 100 100" preserveAspectRatio="none">
        <path className={styles.rule} d={d} />
    </svg>
);

const Sketch = ({ type }: { type: ComingType }) => {
    if (type === 'stat_card') {
        return (
            <>
                <span className={styles.figure} />
                <span className={styles.caption} />
            </>
        );
    }

    if (type === 'line_chart') {
        return (
            <>
                <Rules d={RULES} />
                <div className={styles.trend}>
                    <svg viewBox="0 0 100 100" preserveAspectRatio="none" data-trend="">
                        <path d={TREND} />
                    </svg>
                </div>
            </>
        );
    }

    if (type === 'bar_chart') {
        return (
            <div className={styles.ranking}>
                <Rules d={MARKS} />
                {BARS.map((length, index) => (
                    <span
                        key={length}
                        className={styles.bar}
                        style={{ '--bar': index, '--length': `${length}%` } as React.CSSProperties}
                    >
                        <span data-bar="" />
                    </span>
                ))}
            </div>
        );
    }

    return <Rules d={type === 'table' ? ROWS : RULES} />;
};

/**
 * A card on its way: an expected one, one a drawing call has announced, or
 * one a waiting plan names without its kind, at the rect its card will take.
 * One element draws it from the first guess until its card has landed over
 * it, so every change is a transition from where the last one had got to.
 */
const ComingOutline = ({
    ghost,
    at,
    origin,
    cell,
    titled,
}: {
    ghost: GhostSlot;
    at: Rect;
    origin: { x: number; y: number };
    cell: number;
    titled: boolean;
}) => {
    const { type, guess, title, expected, leaving, taken, order } = ghost;
    // Every kind this outline has been. A past one stays, faded out, so the
    // next kind fades in over it and a change back turns the fade around.
    const [kinds, setKinds] = useState<readonly ComingType[]>([type]);

    if (!kinds.includes(type)) {
        setKinds([...kinds, type]);
    }

    // Once shown, the title stays until the outline goes, through the cards
    // beside it landing and its own.
    const [named, setNamed] = useState(titled);

    if (titled && !named) {
        setNamed(true);
    }

    // A waiting plan names no kind, so its outline keeps the sketch it had, or
    // draws the kind first expected. The first sketch is drawn, and one that
    // replaces another fades in whole.
    const [sketches, setSketches] = useState<readonly ComingType[]>([type ?? guess]);
    const [sketched, setSketched] = useState<ComingType>(type ?? guess);
    const next = type ?? sketched ?? guess;

    if (next !== sketched) {
        setSketched(next);
        setSketches(sketches.includes(next) ? sketches : [...sketches, next]);
    }

    return (
        <div
            className={classNames(
                styles.coming,
                leaving && (taken ? styles.comingLanded : styles.comingLeaving),
            )}
            style={
                {
                    translate: `${origin.x + at.col * cell}px ${origin.y + at.row * cell}px`,
                    width: at.w * cell,
                    height: at.h * cell,
                    '--late': `${lateMs(order)}ms`,
                } as React.CSSProperties
            }
            aria-hidden="true"
            data-coming={ghost.id}
        >
            <div ref={inStep} className={styles.sketch}>
                {sketches.map((kind) => (
                    <div
                        key={kind ?? 'planned'}
                        className={classNames(
                            styles.kind,
                            kind === 'stat_card' ? styles.kindStat : styles.kindChart,
                            kind === sketches[0] && styles.kindFirst,
                        )}
                        data-sketch={kind ?? 'planned'}
                        data-off={kind === sketched ? undefined : ''}
                    >
                        <Sketch type={kind} />
                    </div>
                ))}
            </div>
            <div className={styles.comingLabel}>
                <p className={styles.words}>
                    {kinds.map((kind) => (
                        <span
                            key={kind ?? 'planned'}
                            className={styles.comingKind}
                            data-off={kind === type ? undefined : ''}
                        >
                            {ghostLabel(kind)}
                            {kind && !expected && <span className={styles.drawing}>{DRAWING}</span>}
                        </span>
                    ))}
                </p>
                {title && named && <p className={styles.comingTitle}>{title}</p>}
            </div>
        </div>
    );
};

export default ComingOutline;
