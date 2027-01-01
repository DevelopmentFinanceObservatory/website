import type { ScriptableContext } from 'chart.js';

import { seriesPair } from './chartSetup';

import type { ChartWidget } from '@/lib/chat/widgets';
import { BAR_THICKNESS } from '@/lib/studio/chartFit';
import { lonePoints } from '@/lib/studio/linePoints';
import type { SeriesPair, ThemeDerived } from '@/lib/studio/theme';

/** The checkered fill needs a DOM canvas, so the caller passes in `fill`. */

type DatasetInputs = {
    widget: ChartWidget;
    scale: number;
    theme: ThemeDerived;
    hidden: readonly number[];
    fill: (pair: SeriesPair) => CanvasPattern | string;
};

// A transposed comparison has one series, the period already in the title, so it has no legend.
export const legendShown = (widget: ChartWidget): boolean =>
    widget.series.length > 1 && widget.series.some((s) => s.label) && !widget.horizontal;

export const barCap = (rows: boolean, scale: number): number => (rows ? BAR_THICKNESS : 28) * scale;

export const barDatasets = ({
    widget,
    scale,
    theme,
    hidden,
    fill,
    rows,
}: DatasetInputs & { rows: boolean }) => {
    const cap = barCap(rows, scale);

    return widget.series.map((s, si) => ({
        label: s.label,
        data: s.values,
        hidden: hidden.includes(si),
        backgroundColor: () => fill(seriesPair(theme.series, si)),
        hoverBackgroundColor: seriesPair(theme.series, si)[0],
        // The cap is a fixed fraction of the bar's width. Chart.js has not measured the bars when
        // options resolve, so the width comes from the category slot and the default 0.8/0.9
        // category/bar percentages.
        borderRadius: (ctx: ScriptableContext<'bar'>) => {
            const { chart } = ctx;
            const indexScale = chart.scales[widget.horizontal ? 'y' : 'x'];
            const visible = chart.data.datasets.filter((_, i) => chart.isDatasetVisible(i)).length;
            const categories = chart.data.labels?.length || 1;

            if (!indexScale || !visible) {
                return 4 * scale;
            }

            const span = widget.horizontal ? indexScale.height : indexScale.width;
            const slot = (span / categories) * 0.8;
            const width = Math.min((slot / visible) * 0.9, cap);

            return Math.max(1, width / 3);
        },
        borderSkipped: (widget.horizontal ? 'left' : 'bottom') as 'left' | 'bottom',
        maxBarThickness: cap,
    }));
};

export const lineDatasets = ({ widget, scale, theme, hidden, fill }: DatasetInputs) => {
    const dotRadius = 3 * scale;
    const hoverRadius = 3.5 * scale;
    const borderWidth = 2.5 * scale;
    const hoverBorderWidth = 1;
    // Chart.js sizes the clip margin from the first and last points only, so an interior dot on an
    // axis limit would be cut.
    const clip = Math.max(dotRadius + borderWidth / 2, hoverRadius + hoverBorderWidth / 2);

    return widget.series.map((s, si) => ({
        label: s.label,
        data: s.values,
        hidden: hidden.includes(si),
        borderColor: seriesPair(theme.series, si)[0],
        // A value with a gap on both sides has no line segment, so it gets a dot.
        pointRadius: lonePoints(s.values).map((lone) => (lone ? dotRadius : 0)),
        backgroundColor: () => fill(seriesPair(theme.series, si)),
        borderWidth,
        // Round joins keep a sharp dip or peak at an axis limit inside the clip margin.
        borderJoinStyle: 'round' as const,
        pointHoverRadius: hoverRadius,
        pointHoverBorderWidth: hoverBorderWidth,
        pointHitRadius: 8 * scale,
        clip,
    }));
};
