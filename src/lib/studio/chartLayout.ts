import type { Chart, Plugin, Scale } from 'chart.js';

import type { ValueAxis } from '../chat/widgets.ts';

/** Applies a held resize as soon as the chart's animations end. Chart.js holds a resize that
 *  arrives during an animation until the next draw, and an animation's last frame draws nothing.
 *  The held resize would then undo any made in between, and leave a canvas taller than its plot,
 *  whose foot the card cuts off. */
export const heldResize: Plugin = {
    id: 'heldResize',
    afterRender: (chart) => {
        // Chart.js's own field, which its types leave out.
        const { _resizeBeforeDraw: held } = chart as Chart & { _resizeBeforeDraw?: object | null };

        if (held) {
            chart.draw();
        }
    },
};

/** Gives a value axis the height its ticks and title take. Chart.js limits an axis to half the
 *  plot, so a ranking of one or two bars would report a band that follows the height its card
 *  already has. */
export const fullHeightAxis = {
    afterSetDimensions: (axis: Scale): void => {
        axis.maxHeight = Number.POSITIVE_INFINITY;
    },
};

const MAX_LOG_TICKS = 6;

/** The rules match the image dfo-apis draws of the same card (`_axes` in
 *  src/dfo_apis/v2/component_export.py). A bound the axis leaves out is zero or the data's end on a
 *  linear axis, and the power of ten beyond the data on a logarithmic one. */
export const valueAxisOptions = ({ log, min, max }: ValueAxis) =>
    log ? logAxis({ min, max }) : { beginAtZero: true, min, max };

const logAxis = ({ min, max }: Pick<ValueAxis, 'min' | 'max'>) => ({
    type: 'logarithmic' as const,
    min,
    max,
    // Chart.js would widen the axis to its own ticks, which `afterBuildTicks` replaces.
    bounds: 'data' as const,
    afterDataLimits: (axis: Scale): void => {
        const data = axis.getMinMax(true);

        // Every series is hidden.
        if (!Number.isFinite(data.min) || !Number.isFinite(data.max)) return;

        const low = min === undefined ? Math.floor(Math.log10(data.min)) : Math.log10(min);
        const high = max === undefined ? Math.ceil(Math.log10(data.max)) : Math.log10(max);
        const margin = high > low ? 0 : 1;

        axis.min = 10 ** (low - margin);
        axis.max = 10 ** (high + margin);
    },
    afterBuildTicks: (axis: Scale): void => {
        const [low, high] = [Math.log10(axis.min), Math.log10(axis.max)];
        const first = Math.ceil(low);
        const powers = Math.floor(high) - first + 1;
        const step = Math.ceil(powers / MAX_LOG_TICKS) || 1;
        const marks = Array.from(
            { length: Math.ceil(powers / step) },
            (_, index) => 10 ** (first + index * step),
        );
        // Under three powers of ten, five values spaced evenly along the axis.
        const spaced = Array.from({ length: 5 }, (_, at) => 10 ** (low + ((high - low) * at) / 4));

        axis.ticks = (marks.length < 3 ? spaced : marks).map((value) => ({ value }));
    },
});
