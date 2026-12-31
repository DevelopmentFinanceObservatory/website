/**
 * How a chart writes its values. The chart's unit rides on the Chart.js
 * options as a plain string, since the HTML tooltip receives the chart alone.
 * A function would not survive the trip, because Chart.js calls any root
 * option whose name does not start with "on" with its context before
 * handing it back.
 */

import { formatAxis } from '../chat/widgets.ts';
import {
    compact,
    isPercentUnit,
    isRelativeChangeUnit,
    significant,
    unitWords,
} from './statFace.ts';

/** The options entry that carries the chart's unit ("Percent", "USD"). */
export const valueUnitOption = (unit: string | undefined): { valueUnit: string | undefined } => ({
    valueUnit: unit,
});

/** The value axis title: the unit in words ("US Dollar", "Person"), shown
 *  for any unit but a percentage, whose ticks already carry the % sign, and
 *  whether the axis is logarithmic. */
export const valueAxisTitle = (
    unit: string | undefined,
    log = false,
): { display: boolean; text: string } => {
    const words = unitWords(unit);
    const text = log ? (words ? `${words} · log scale` : 'Log scale') : (words ?? '');

    return { display: text !== '', text };
};

const tickText = (value: number, unit: string | undefined, digits?: number): string => {
    const relative = isRelativeChangeUnit(unit);
    const percent = relative || isPercentUnit(unit);
    const shown = relative ? value * 100 : value;

    if (digits) return percent ? `${significant(shown, digits)}%` : compact(shown, '', digits);

    // `formatAxis` rounds these to two decimals.
    return Math.abs(shown) < 0.1
        ? `${Number(shown.toPrecision(2))}${percent ? '%' : ''}`
        : formatAxis(value, unit);
};

/** The number beside a tick of the value axis whose ticks are at `values`. Ticks that would share a
 *  label are all written with the fewest significant digits that tell them apart. */
export const axisTick = (
    value: number,
    unit: string | undefined,
    values: readonly number[],
): string => {
    const digits = [undefined, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].find(
        (count) =>
            new Set(values.map((tick) => tickText(tick, unit, count))).size === values.length,
    );

    return tickText(value, unit, digits);
};

type Point = { x?: number | null; y?: number | null };

// The point's number on the value axis: y, or x once the chart is transposed.
const pointValue = (chart: { options: unknown }, parsed: Point): number =>
    parsed[(chart.options as { indexAxis?: string }).indexAxis === 'y' ? 'x' : 'y'] ?? 0;

/** A tooltip point's value as a number, read off the value axis: y, or x
 *  once the chart is transposed. A percentage carries its % sign ("5.33%");
 *  any other unit is left to `tooltipUnit`. */
export const tooltipValue = (chart: { options: unknown }, parsed: Point): string =>
    formatAxis(pointValue(chart, parsed), (chart.options as { valueUnit?: string }).valueUnit);

/** The chart's unit in words ("US Dollar"), which the tooltip shows once
 *  for all its series, or null for a percentage or a chart with no unit.
 *  `parsed` is the one point the words stand beside, when there is one. */
export const tooltipUnit = (chart: { options: unknown }, parsed?: Point): string | null =>
    unitWords(
        (chart.options as { valueUnit?: string }).valueUnit,
        parsed && pointValue(chart, parsed),
    );
