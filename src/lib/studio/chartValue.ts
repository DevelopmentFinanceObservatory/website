/** How a chart writes its values. The unit is a plain string on the Chart.js options, since the
 *  HTML tooltip receives the chart alone. A function would not work, because Chart.js calls any
 *  root option whose name does not start with "on". */

import { figureText, tickText, unitWords } from './statFace.ts';

export const valueUnitOption = (unit: string | undefined): { valueUnit: string | undefined } => ({
    valueUnit: unit,
});

export const valueAxisTitle = (
    unit: string | undefined,
    log = false,
): { display: boolean; text: string } => {
    const words = unitWords(unit);
    const text = log ? (words ? `${words} · log scale` : 'Log scale') : (words ?? '');

    return { display: text !== '', text };
};

/** Precise enough to tell the tick from the nearer of its neighbours, which a logarithmic axis
 *  spaces unevenly. */
export const axisTick = (
    values: readonly number[],
    index: number,
    unit: string | undefined,
): string => {
    const value = values[index];
    const gaps = [values[index - 1], values[index + 1]]
        .filter((other) => other !== undefined)
        .map((other) => Math.abs(other - value));

    return gaps.length
        ? tickText(value, unit, Number(Math.min(...gaps).toPrecision(2)))
        : figureText(value, unit);
};

type Point = { x?: number | null; y?: number | null };

const pointValue = (chart: { options: unknown }, parsed: Point): number =>
    parsed[(chart.options as { indexAxis?: string }).indexAxis === 'y' ? 'x' : 'y'] ?? 0;

/** A percentage has its % sign ("5.33%"). `tooltipUnit` gives any other unit. */
export const tooltipValue = (chart: { options: unknown }, parsed: Point): string =>
    figureText(pointValue(chart, parsed), (chart.options as { valueUnit?: string }).valueUnit);

export const tooltipUnit = (chart: { options: unknown }, parsed?: Point): string | null =>
    unitWords(
        (chart.options as { valueUnit?: string }).valueUnit,
        parsed && pointValue(chart, parsed),
    );
