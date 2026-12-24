import type { ChartWidget } from '../chat/widgets';
import { formatPeriod } from './period.ts';

/**
 * Bars over a single period compare named things, not moments: the series ARE
 * the categories. Transposed, the names run down the side and the value axis
 * carries the amount, so nothing is encoded twice — one period means a colour
 * per series would stand for nothing, and the card draws a single colour once
 * there is one series. The period moves into the title, where a constant
 * belongs.
 *
 * The platform resolves this shape itself on an entity-mode chart, handing us
 * the plot already transposed; `transposedPeriod` names that period, and the
 * chart only needs marking. Without it the fact-summary sketch is tested the
 * same way and transposed here.
 *
 * `periods` and `transposedPeriod` are the platform's own strings
 * ("2015/2024"), whatever the chart's categories show.
 *
 * `horizontal` is always set, so a chart redrawn from a fresh payload loses
 * the shape as readily as it gains it.
 */
export const comparison = (
    chart: ChartWidget,
    periods: string[],
    series: { label: string; values: (number | null)[] }[],
    transposedPeriod?: string | null,
): ChartWidget => {
    if (chart.chartType !== 'bar') {
        return chart;
    }

    if (transposedPeriod) {
        return { ...chart, title: titled(chart.title, transposedPeriod), horizontal: true };
    }

    const period = periods[0];

    if (periods.length !== 1 || series.length < 2 || !period) {
        return { ...chart, horizontal: false };
    }

    return {
        ...chart,
        title: titled(chart.title, period),
        categories: series.map((entry) => entry.label),
        series: [
            { label: formatPeriod(period), values: series.map((entry) => entry.values[0] ?? null) },
        ],
        horizontal: true,
    };
};

// A period arrives as "2015/2024"; titles write it that way, with a dash or
// with "to", and any of the three already states it.
const titled = (title: string, period: string): string => {
    const worded = period.replace('/', ' to ');

    return [period, period.replace('/', '–'), worded].some((said) => title.includes(said))
        ? title
        : `${title}, ${worded}`;
};
