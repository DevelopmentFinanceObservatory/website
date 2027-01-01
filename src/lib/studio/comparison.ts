import type { ChartWidget } from '../chat/widgets';
import { formatPeriod } from './period.ts';

/**
 * Bars over a single period compare named things, so the series are the categories. Transposed, the
 * names run down the side in a single colour, since a colour per series would stand for nothing,
 * and the period moves into the title.
 * The platform transposes an entity-mode chart itself and `transposedPeriod` names its period, so
 * that chart only needs marking. The fact-summary sketch comes without it and is transposed here.
 * `periods` and `transposedPeriod` are the platform's own strings ("2015/2024"), whatever the
 * categories show.
 * `horizontal` is always set, so a chart redrawn from a fresh payload can lose the shape as well as
 * gain it.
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

// A title may write the period as "2015/2024", with a dash or with "to", and each already states
// it.
const titled = (title: string, period: string): string => {
    const worded = period.replace('/', ' to ');

    return [period, period.replace('/', '–'), worded].some((said) => title.includes(said))
        ? title
        : `${title}, ${worded}`;
};
