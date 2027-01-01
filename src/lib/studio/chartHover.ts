/**
 * Which series a chart's hover names. The hover takes the whole category slot under the pointer, so
 * tiny bars stay reachable, and the tooltip names the nearest series in it.
 * Lines in a slot share one position along the category axis, so the nearest in height wins.
 * Grouped bars stand side by side, so the nearest across the slot wins, whatever its height.
 * Holding Shift lists every series, largest first.
 */

export type SlotPoint = { x: number; y: number; value: number | null | undefined };

const hasValue = (value: number | null | undefined): value is number =>
    value != null && Number.isFinite(value);

/** The category axis for bars and the value axis for lines. `indexAxis` is the chart's category
 *  axis, `y` once a bar chart is transposed. */
export const separatingAxis = (bars: boolean, indexAxis: 'x' | 'y'): 'x' | 'y' => {
    const valueAxis = indexAxis === 'x' ? 'y' : 'x';

    return bars ? indexAxis : valueAxis;
};

/** Skips points without a value. The first wins a tie, so a single series always names itself. */
export const nearestPoint = (
    points: readonly SlotPoint[],
    pointer: { x: number; y: number },
    axis: 'x' | 'y',
): number | null => {
    let best: number | null = null;
    let bestDistance = Infinity;

    points.forEach((point, index) => {
        if (!hasValue(point.value)) {
            return;
        }

        const distance = Math.abs(point[axis] - pointer[axis]);

        if (distance < bestDistance) {
            best = index;
            bestDistance = distance;
        }
    });

    return best;
};

export const largestFirst = (values: readonly (number | null | undefined)[]): number[] =>
    values
        .flatMap((value, index) => (hasValue(value) ? [index] : []))
        .sort((a, b) => values[b]! - values[a]!);
