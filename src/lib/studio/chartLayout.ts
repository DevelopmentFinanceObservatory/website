/**
 * Two corrections to how Chart.js sizes a chart to its card: a resize it
 * would apply late, and the ceiling it puts on a ranking's value axis.
 */

import type { Chart, Plugin, Scale } from 'chart.js';

/**
 * Applies a held resize as soon as the chart's animations end.
 *
 * Chart.js holds a resize that arrives during an animation and applies it at
 * the next draw. An animation's last frame draws nothing, so a resize held
 * there would wait for a later draw and undo any resize made in between,
 * leaving a canvas taller than its plot, whose foot the card cuts off.
 */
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

/**
 * Value-axis options that give the axis the height its ticks and title take,
 * whatever the plot's height. Chart.js limits an axis to half the plot, so a
 * ranking of one or two bars would report a band that follows the height its
 * card already has.
 */
export const fullHeightAxis = {
    afterSetDimensions: (axis: Scale): void => {
        axis.maxHeight = Number.POSITIVE_INFINITY;
    },
};
