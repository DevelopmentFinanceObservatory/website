import classNames from 'classnames';

import styles from './UsageMeter.module.scss';

type UsageMeterProps = {
    // Calls counted so far in the period. A count that includes refused calls
    // can exceed `limit`; the bar stops at full. Null when the count cannot be
    // read, shown as a dash over an empty bar.
    used: number | null;
    limit: number;
    // Read out with the numbers, for example "MCP calls today".
    label: string;
    // 'stacked' puts the count above the bar; 'inline' puts it to the right.
    layout?: 'stacked' | 'inline';
    className?: string;
};

/**
 * A thermometer: a bar filled to `used / limit`, with the count above it.
 * It turns red at the limit.
 */
const UsageMeter = ({ used, limit, label, layout = 'stacked', className }: UsageMeterProps) => {
    const known = used !== null;
    const count = known ? used.toLocaleString('en-GB') : '–';
    const shown = Math.min(used ?? 0, limit);
    const ratio = limit > 0 || !known ? shown / Math.max(limit, 1) : 1;
    const full = known && used >= limit;

    return (
        <div
            className={classNames(
                styles.meter,
                layout === 'inline' && styles.inline,
                full && styles.full,
                className,
            )}
        >
            <span className={styles.count} aria-hidden>
                {count}
            </span>
            <div
                className={styles.track}
                role="meter"
                aria-label={label}
                aria-valuemin={0}
                aria-valuemax={limit}
                aria-valuenow={shown}
                aria-valuetext={`${known ? count : 'Not available'} of ${limit.toLocaleString('en-GB')}`}
            >
                <span className={styles.fill} style={{ width: `${ratio * 100}%` }} />
            </div>
        </div>
    );
};

export default UsageMeter;
