export const BARS = [92, 70, 54, 38, 24] as const;

const trendAt = (u: number): number =>
    48 +
    20 * Math.sin(2 * Math.PI * u + 2.6) +
    9 * Math.sin(4 * Math.PI * u + 0.6) +
    4 * Math.sin(6 * Math.PI * u + 1.9);

const TREND_STEPS = 48;

export const TREND = Array.from({ length: TREND_STEPS + 1 }, (_, step) => {
    const u = step / TREND_STEPS;

    return `${step ? 'L' : 'M'}${(u * 100).toFixed(2)} ${trendAt(u).toFixed(2)}`;
}).join('');

/**
 * How a chart takes over from a sketch, in client px: a line's points by their heights at each x, a
 * ranking's bars by their ends at each y.
 */
export type SketchEdge = (along: number) => number;

const between = (at: number, points: readonly { at: number; edge: number }[]): number => {
    const after = points.findIndex((point) => point.at >= at);

    if (after <= 0) {
        return points.at(after)!.edge;
    }

    const [a, b] = [points[after - 1]!, points[after]!];

    return a.edge + ((b.edge - a.edge) * (at - a.at)) / (b.at - a.at);
};

export const readSketch = (canvas: HTMLElement, kind: 'line' | 'ranking'): SketchEdge | null => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        return null;
    }

    const plot = canvas.getBoundingClientRect();
    const [x, y] = [plot.left + plot.width / 2, plot.top + plot.height / 2];
    const outline = [...document.querySelectorAll('[data-coming]')].findLast((each) => {
        const box = each.getBoundingClientRect();

        return box.left < x && x < box.right && box.top < y && y < box.bottom;
    });

    if (kind === 'line') {
        const box = outline
            ?.querySelector('[data-sketch="line_chart"]:not([data-off]) [data-trend]')
            ?.getBoundingClientRect();

        return box?.width
            ? (at) => box.top + (trendAt((at - box.left) / box.width) / 100) * box.height
            : null;
    }

    const ends = [
        ...(outline?.querySelectorAll('[data-sketch="bar_chart"]:not([data-off]) [data-bar]') ??
            []),
    ].map((bar) => {
        const { top, height, right } = bar.getBoundingClientRect();

        return { at: top + height / 2, edge: right };
    });

    return ends.length ? (at) => between(at, ends) : null;
};
