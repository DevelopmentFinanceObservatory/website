import {
    BarController,
    BarElement,
    CategoryScale,
    Chart as ChartJS,
    type ChartOptions,
    LinearScale,
    LineController,
    LineElement,
    LogarithmicScale,
    Plugin,
    PointElement,
    Scale,
    type ScriptableContext,
    type Tick,
    Tooltip,
    TooltipModel,
} from 'chart.js';
import type { CSSProperties } from 'react';

import styles from '../cards/ChartCard.module.scss';
import { readSketch, type SketchEdge } from '../sketch';

import { type ValueAxis } from '@/lib/chat/widgets';
import {
    GUTTER_SHARE,
    LABEL_LINE_HEIGHT,
    LABEL_LINES,
    labelFontSize,
    wrapLabel,
} from '@/lib/studio/chartFit';
import { largestFirst, nearestPoint, separatingAxis } from '@/lib/studio/chartHover';
import { fullHeightAxis, heldResize, valueAxisOptions } from '@/lib/studio/chartLayout';
import {
    axisTick,
    tooltipUnit,
    tooltipValue,
    valueAxisTitle,
    valueUnitOption,
} from '@/lib/studio/chartValue';
import { legendLabels } from '@/lib/studio/seriesLabels';
import type { SeriesPair, ThemeDerived } from '@/lib/studio/theme';

/**
 * Chart.js for the whiteboard. CSS custom properties do not reach a 2D context, so the theme's
 * resolved hex values are passed in as options.
 */

export const seriesPair = (series: SeriesPair[], index: number): SeriesPair =>
    series[index % series.length]!;

export const seriesVars = (series: SeriesPair[], index: number): CSSProperties => {
    const [dark, light] = seriesPair(series, index);

    return { '--series-dark': dark, '--series-light': light } as CSSProperties;
};

ChartJS.register(
    BarController,
    BarElement,
    CategoryScale,
    LinearScale,
    LineController,
    LineElement,
    LogarithmicScale,
    PointElement,
    Tooltip,
);
ChartJS.defaults.font.family = 'Outfit';

const hoverGuide: Plugin<'bar' | 'line', { color: string }> = {
    id: 'hoverGuide',
    beforeDatasetsDraw: (chart, _args, options) => {
        const active = chart.getActiveElements();

        if (!active.length) {
            return;
        }

        const { top, bottom, left, right } = chart.chartArea;
        const { ctx } = chart;
        const element = active[0]!.element;

        ctx.save();
        ctx.beginPath();

        if (chart.options.indexAxis === 'y') {
            ctx.moveTo(left, element.y);
            ctx.lineTo(right, element.y);
        } else {
            ctx.moveTo(element.x, top);
            ctx.lineTo(element.x, bottom);
        }

        ctx.strokeStyle = options.color;
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.restore();
    },
};

ChartJS.register(hoverGuide);

// Tells the card each time the chart has laid itself out, so the card does not read the layout from
// before a resize.
const layoutReport: Plugin<'bar' | 'line', { onLayout?: (chart: ChartJS) => void }> = {
    id: 'layoutReport',
    afterLayout: (chart, _args, options) => options.onLayout?.(chart),
};

ChartJS.register(layoutReport, heldResize);

export type RowsLayout = { width: number; band: number; lines: number };

// The bars' checkered weave, the same pattern the SCSS mixin paints on the legend swatches. It
// needs a DOM canvas, so it is built at first draw.
const patternCache = new Map<string, CanvasPattern | string>();

export const checkerPattern = (pair: SeriesPair, scale: number): CanvasPattern | string => {
    const tileSize = Math.max(2, Math.round(6 * scale));
    const [dark, light] = pair;
    const key = `${dark}:${light}:${tileSize}`;
    const cached = patternCache.get(key);

    if (cached) {
        return cached;
    }

    const tile = document.createElement('canvas');

    tile.width = tileSize;
    tile.height = tileSize;

    const ctx = tile.getContext('2d');
    let fill: CanvasPattern | string = dark;

    if (ctx) {
        const half = tileSize / 2;

        ctx.fillStyle = light;
        ctx.fillRect(0, 0, tileSize, tileSize);
        ctx.fillStyle = dark;
        ctx.fillRect(0, 0, half, half);
        ctx.fillRect(half, half, half, half);
        fill = ctx.createPattern(tile, 'repeat') ?? dark;
    }

    patternCache.set(key, fill);

    return fill;
};

// The length cap keeps a tilted name from eating the plot. The tooltip has the full name.
const LABEL_MAX = 24;

const elideLabel = (label: string): string =>
    label.length > LABEL_MAX ? `${label.slice(0, LABEL_MAX - 1)}…` : label;

const escapeHtml = (text: string): string =>
    text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

type ChartTooltip = TooltipModel<'bar'> | TooltipModel<'line'>;

const pointers = new WeakMap<ChartJS, { x: number; y: number }>();
const focused = new WeakMap<ChartJS, number>();

// `shiftHeld` lists every series in the tip. `tipShift` is whether the tip on show was drawn with
// it.
let shiftHeld = false;
let tipShift = false;

let scrolledSlot: string | null = null;

const slotOf = (chart: ChartJS, index: number) => `${chart.id}:${index}`;

type SeriesFocusOptions = { onFocus?: (index: number | null) => void };

const setFocus = (chart: ChartJS, index: number | undefined) => {
    if (focused.get(chart) === index) {
        return;
    }

    if (index === undefined) {
        focused.delete(chart);
    } else {
        focused.set(chart, index);
    }

    (chart.options.plugins as { seriesFocus?: SeriesFocusOptions }).seriesFocus?.onFocus?.(
        index ?? null,
    );
};

const DIMMED = 0.25;

const valueOf = (chart: ChartJS, parsed: unknown): number | null | undefined =>
    (parsed as { x?: number | null; y?: number | null })[
        chart.options.indexAxis === 'y' ? 'x' : 'y'
    ];

const nearestOf = (chart: ChartJS, tooltip: ChartTooltip) => {
    const points = tooltip.opacity === 0 ? [] : (tooltip.dataPoints ?? []);
    const indexAxis = chart.options.indexAxis === 'y' ? 'y' : 'x';
    const at = nearestPoint(
        points.map(({ element, parsed }) => ({
            x: element.x,
            y: element.y,
            value: valueOf(chart, parsed),
        })),
        pointers.get(chart) ?? { x: tooltip.caretX, y: tooltip.caretY },
        separatingAxis((chart.config as { type?: string }).type === 'bar', indexAxis),
    );

    return at == null ? undefined : points[at];
};

// One `.chartTip` element for all charts, parented to `<body>` so no card's overflow can clip it.
// It names the series nearest the pointer, or every series in the slot while Shift is held.
let sharedTip: HTMLDivElement | null = null;
let tipChart: ChartJS | null = null;

const hoverless = (): boolean => window.matchMedia('(hover: none)').matches;

const dismissTip = () => {
    const chart = tipChart;

    if (!chart?.tooltip) {
        return;
    }

    chart.tooltip.setActiveElements([], { x: 0, y: 0 });
    chart.setActiveElements([]);
    setFocus(chart, undefined);
    chart.draw();
};

const onShift = (event: KeyboardEvent) => {
    const held = event.shiftKey;

    if (event.key !== 'Shift' || held === shiftHeld) {
        return;
    }

    shiftHeld = held;

    if (tipChart?.tooltip && focused.has(tipChart)) {
        htmlTooltip({ chart: tipChart, tooltip: tipChart.tooltip });
    }
};

const createTip = (): HTMLDivElement => {
    const tip = document.createElement('div');

    tip.className = styles.chartTip!;
    document.body.appendChild(tip);

    // Touch has no mouseout, so a touch anywhere else hides the tip.
    document.addEventListener(
        'pointerdown',
        (event) => {
            if (event.pointerType === 'touch' && !(event.target as HTMLElement).closest('canvas')) {
                dismissTip();
            }
        },
        { capture: true, passive: true },
    );
    document.addEventListener('keydown', onShift);
    document.addEventListener('keyup', onShift);

    return tip;
};

const tipRow = (
    chart: ChartJS,
    point: ChartTooltip['dataPoints'][number],
    name: string,
    near: boolean,
): string => {
    const [dark, light] = seriesPair(
        (chart.options as { seriesPalette?: SeriesPair[] }).seriesPalette ?? [],
        point.datasetIndex,
    ) ?? ['#484842', '#5e5e52'];
    const rowClass = near ? `${styles.chartTipRow} ${styles.chartTipNear}` : styles.chartTipRow;

    return `<span class="${rowClass}"><span class="${styles.chartTipDot}" style="--series-dark:${dark};--series-light:${light}"></span><span class="${styles.chartTipLabel}">${escapeHtml(name)}</span><span class="${styles.chartTipValue}">${escapeHtml(tooltipValue(chart, point.parsed))}</span></span>`;
};

// Shift turns a wheel's travel sideways in most browsers, so either axis scrolls the tip.
const onTipWheel = (event: WheelEvent) => {
    const canvas = event.currentTarget as HTMLCanvasElement;

    if (!sharedTip || tipChart?.canvas !== canvas || !tipShift) {
        canvas.removeEventListener('wheel', onTipWheel);

        return;
    }

    // The page misses a keyup sent to another frame or window, so the event says whether Shift is
    // still down.
    if (!event.shiftKey) {
        shiftHeld = false;

        if (tipChart.tooltip) {
            htmlTooltip({ chart: tipChart, tooltip: tipChart.tooltip });
        }

        return;
    }

    event.preventDefault();
    event.stopPropagation();

    const point = tipChart.tooltip?.dataPoints?.[0];
    const line = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : 1;

    sharedTip.scrollTop += (event.deltaY || event.deltaX) * line;
    scrolledSlot = point ? slotOf(tipChart, point.dataIndex) : null;
};

const fitTip = (tip: HTMLElement, chart: ChartJS, room: number, kept: number | null) => {
    tip.classList.remove(styles.chartTipWide!);
    tip.classList.toggle(styles.chartTipWide!, tip.scrollHeight > room);

    if (tip.scrollHeight <= tip.clientHeight) {
        chart.canvas.removeEventListener('wheel', onTipWheel);

        return;
    }

    chart.canvas.addEventListener('wheel', onTipWheel, { passive: false });

    if (kept !== null) {
        tip.scrollTop = kept;

        return;
    }

    const head = tip.querySelector<HTMLElement>(`.${styles.chartTipHead}`);
    const near = tip.querySelector<HTMLElement>(`.${styles.chartTipNear}`);

    tip.scrollTop = near
        ? near.offsetTop - (tip.clientHeight + (head?.offsetHeight ?? 0) - near.offsetHeight) / 2
        : 0;
};

const htmlTooltip = ({ chart, tooltip }: { chart: ChartJS; tooltip: ChartTooltip }) => {
    sharedTip ??= createTip();

    const tip = sharedTip;
    const near = nearestOf(chart, tooltip);

    if (!near) {
        setFocus(chart, undefined);

        if (tipChart === chart) {
            scrolledSlot = null;
            tip.style.opacity = '0';
            tipChart = null;
        }

        return;
    }

    setFocus(chart, near.datasetIndex);
    tipChart = chart;
    tipShift = shiftHeld;

    if (!shiftHeld || scrolledSlot !== slotOf(chart, near.dataIndex)) {
        scrolledSlot = null;
    }

    const kept = scrolledSlot === null ? null : tip.scrollTop;

    // The theme variables are on the canvas root, outside which the tip stands, so they are copied
    // across.
    const themeRoot = chart.canvas.closest<HTMLElement>('[style*="--th-"]');

    if (themeRoot) {
        for (const name of ['--th-popup', '--th-text']) {
            tip.style.setProperty(name, themeRoot.style.getPropertyValue(name));
        }
    }

    const labels = chart.data.datasets.map((dataset) => String(dataset.label ?? ''));
    const names = (chart.options as { seriesShortNames?: boolean }).seriesShortNames
        ? legendLabels(labels)
        : labels;
    const points = tooltip.dataPoints ?? [];
    const order = largestFirst(points.map(({ parsed }) => valueOf(chart, parsed)));
    const unit = tooltipUnit(chart, shiftHeld ? undefined : near.parsed);
    const title =
        `<span class="${styles.chartTipHead}"><span class="${styles.chartTipTitle}">${escapeHtml(tooltip.title.join(' '))}</span>` +
        (unit ? `<span class="${styles.chartTipUnit}">${escapeHtml(unit)}</span>` : '') +
        '</span>';

    if (shiftHeld) {
        tip.innerHTML =
            title +
            order
                .map((at) => {
                    const point = points[at]!;

                    return tipRow(
                        chart,
                        point,
                        names[point.datasetIndex] ?? '',
                        point.datasetIndex === near.datasetIndex,
                    );
                })
                .join('');
    } else {
        const hint =
            order.length > 1 && !hoverless()
                ? `<span class="${styles.chartTipHint}">Shift: every series</span>`
                : '';

        tip.innerHTML = title + tipRow(chart, near, names[near.datasetIndex] ?? '', false) + hint;
    }

    tip.style.opacity = '1';

    const rect = chart.canvas.getBoundingClientRect();
    const pointX = rect.left + near.element.x;
    const pointY = rect.top + near.element.y;
    const gap = 12;
    const edge = 8;

    fitTip(tip, chart, window.innerHeight - 2 * edge, kept);

    const tipW = tip.offsetWidth;
    const tipH = tip.offsetHeight;
    let x = pointX + gap;
    let y = pointY - gap - tipH;

    if (x + tipW > window.innerWidth - edge) {
        x = pointX - gap - tipW;
    }

    if (y < edge) {
        y = pointY + gap;
    }

    x = Math.max(edge, Math.min(window.innerWidth - tipW - edge, x));
    y = Math.max(edge, Math.min(window.innerHeight - tipH - edge, y));

    tip.style.transform = `translate(${x}px, ${y}px)`;
};

const isDimmed = (chart: ChartJS, index: number): boolean => {
    const named = focused.get(chart);

    return named !== undefined && named !== index;
};

// Chart.js calls the tooltip only when the slot changes, so this plugin redraws it when the nearest
// series changes within a slot or Shift goes down or up. Registered after Tooltip, so its
// `afterEvent` runs once the tooltip has taken the event.
const seriesFocus: Plugin<'bar' | 'line', SeriesFocusOptions> = {
    id: 'seriesFocus',
    beforeEvent: (chart, { event }) => {
        if (event.x != null && event.y != null) {
            pointers.set(chart, { x: event.x, y: event.y });
        }

        if (event.native instanceof MouseEvent) {
            shiftHeld = event.native.shiftKey;
        }
    },
    afterEvent: (chart, args) => {
        const { tooltip } = chart;
        const shown = focused.get(chart);

        if (
            tooltip &&
            (nearestOf(chart, tooltip)?.datasetIndex !== shown ||
                (shown !== undefined && tipShift !== shiftHeld))
        ) {
            htmlTooltip({ chart, tooltip });
            args.changed = true;
        }
    },
    beforeDestroy: (chart) => {
        if (tipChart === chart) {
            tipChart = null;

            if (sharedTip) {
                sharedTip.style.opacity = '0';
            }
        }
    },
    beforeDatasetDraw: (chart, { index }) => {
        if (isDimmed(chart, index)) {
            chart.ctx.save();
            chart.ctx.globalAlpha = DIMMED;
        }
    },
    afterDatasetDraw: (chart, { index }) => {
        if (isDimmed(chart, index)) {
            chart.ctx.restore();
        }
    },
};

ChartJS.register(seriesFocus);

type LandingKind = 'line' | 'ranking';

const LAND_DUR = 560;

const landingAnimations = (kind: LandingKind, edge: SketchEdge): ChartOptions['animations'] => {
    const [value, index] = kind === 'line' ? (['y', 'x'] as const) : (['x', 'y'] as const);

    return {
        [value]: {
            type: 'number',
            duration: LAND_DUR,
            easing: 'easeInOutCubic',
            from: ({ chart, dataIndex }: ScriptableContext<'line' | 'bar'>) => {
                const at = chart.scales[index]?.getPixelForValue(dataIndex);

                if (typeof at !== 'number') {
                    return undefined;
                }

                const { left, top } = chart.canvas.getBoundingClientRect();
                const [start, across] = kind === 'line' ? [top, left] : [left, top];

                return edge(across + at) - start;
            },
        },
    };
};

const drawn = new WeakSet<ChartJS>();

// A chart's first draw over an outline: points or bars start where the outline's sketch stands
// instead of growing from the axis. The animation applies to the first update alone, because one
// left in the options would animate every resize.
const landing: Plugin<'bar' | 'line', { kind?: LandingKind }> = {
    id: 'landing',
    beforeUpdate: (chart, _args, { kind }) => {
        if (!kind || drawn.has(chart)) {
            return;
        }

        const edge = readSketch(chart.canvas, kind);

        if (edge) {
            chart.options.animations = landingAnimations(kind, edge);
        }
    },
    afterUpdate: (chart) => {
        if (!drawn.has(chart)) {
            drawn.add(chart);
            delete chart.options.animations;
        }
    },
};

ChartJS.register(landing);

// Options are built per scale factor and theme, because Chart.js draws in raw px and cannot read
// CSS variables.
//
// `rows` marks a ranking (`plotShape` in lib/studio/chartFit). `spark` draws the bare line with no
// axes. `ordinal` marks a line of ranks, whose value axis runs down from rank 1. `valueAxis` is
// what the author fixed of any other value axis.
export const buildChartOptions = (
    scale: number,
    autoSkip: boolean,
    theme: ThemeDerived,
    {
        horizontal = false,
        unit,
        rows = false,
        fontsReady = true,
        legend = false,
        spark = false,
        ordinal = false,
        valueAxis = {},
        onLayout,
        onFocus,
        landsOn,
    }: {
        horizontal?: boolean;
        unit?: string;
        rows?: boolean;
        fontsReady?: boolean;
        spark?: boolean;
        ordinal?: boolean;
        valueAxis?: ValueAxis;
        legend?: boolean;
        onLayout?: (layout: RowsLayout) => void;
        onFocus?: (index: number | null) => void;
        landsOn?: LandingKind;
    } = {},
) => {
    // Chart.js caches text widths by font for the life of a scale. Naming the fallback until the
    // faces have loaded gives the loaded face a clean set.
    const labelFont = {
        family: fontsReady ? 'Outfit' : 'Outfit, sans-serif',
        size: labelFontSize(scale),
        weight: 700 as const,
    };
    const categoryPadding = 3 * scale;

    const gutterLabel = (chart: ChartJS, label: string, lines?: number): string | string[] => {
        const { ctx } = chart;
        const budget = chart.width * GUTTER_SHARE;

        ctx.save();
        ctx.font = `${labelFont.weight} ${labelFont.size}px ${labelFont.family}`;

        const wrapped = wrapLabel(label, (text) => ctx.measureText(text).width <= budget, lines);

        ctx.restore();

        return wrapped;
    };

    const linesOf = (chart: ChartJS, label: unknown): number =>
        [gutterLabel(chart, String(label ?? ''))].flat().length;

    // The inset Chart.js leaves above a ranking's rows: half the last category's label plus the
    // tick padding, as its `_calculatePadding` does. It is worked out here because the figure
    // Chart.js has follows the last label auto-skip kept, which depends on the plot's height.
    const rowsInset = (chart: ChartJS): number => {
        const lines = linesOf(chart, chart.data.labels?.at(-1));

        return (lines * labelFont.size * LABEL_LINE_HEIGHT) / 2 + categoryPadding;
    };

    const reportLayout = (chart: ChartJS) => {
        const axis = chart.scales.x;

        if (!axis || !onLayout) {
            return;
        }

        onLayout({
            width: chart.width,
            band: axis.height + rowsInset(chart),
            lines: Math.max(1, ...(chart.data.labels ?? []).map((label) => linesOf(chart, label))),
        });
    };

    const touch = typeof window !== 'undefined' && window.matchMedia('(hover: none)').matches;

    const readableScales = {
        [horizontal ? 'y' : 'x']: {
            grid: { display: false },
            border: { display: false },
            ticks: {
                color: theme.text,
                font: labelFont,
                maxRotation: 45,
                autoSkip,
                // A ranking's name can fill the row's pitch, so any padding would skip names a full
                // pitch holds.
                autoSkipPadding: rows ? 0 : 6 * scale,
                padding: categoryPadding,
                callback(this: Scale, value: number | string): string | string[] {
                    const label = this.getLabelForValue(Number(value));

                    if (!rows) {
                        return elideLabel(label);
                    }

                    // In a plot too short for every line, a taller label would make auto-skip drop
                    // names.
                    const pitch = this.height / (this.chart.data.labels?.length || 1);
                    const room = Math.floor(pitch / (labelFont.size * LABEL_LINE_HEIGHT));

                    return gutterLabel(this.chart, label, Math.max(LABEL_LINES, room));
                },
            },
        },
        [horizontal ? 'x' : 'y']: {
            ...(rows && fullHeightAxis),
            ...(ordinal ? { reverse: true, min: 1 } : valueAxisOptions(valueAxis)),
            grid: { color: theme.line, tickLength: 8 * scale },
            border: { display: false },
            title: {
                ...valueAxisTitle(unit, !ordinal && valueAxis.log),
                color: theme.text,
                font: labelFont,
                padding: 4 * scale,
            },
            ticks: {
                // A logarithmic axis sets its ticks itself. Chart.js would leave out the grid lines
                // past the limit, and skip some powers of ten.
                ...(valueAxis.log && !ordinal ? { autoSkip: false } : { maxTicksLimit: 4 }),
                ...(ordinal && { precision: 0 }),
                color: theme.text,
                font: labelFont,
                padding: 6 * scale,
                callback: (_value: number | string, index: number, ticks: Tick[]) =>
                    axisTick(
                        ticks.map((tick) => tick.value),
                        index,
                        unit,
                    ),
            },
        },
    };

    const sparkScales = {
        x: { display: false },
        y: {
            ...(ordinal ? { reverse: true } : valueAxisOptions(valueAxis)),
            display: false,
            beginAtZero: false,
        },
    };

    return {
        responsive: true,
        maintainAspectRatio: false,
        // On touch the tooltip comes on a tap, because a finger dragging across the plot pans the
        // sheet.
        events: (touch
            ? ['click', 'mouseout']
            : [
                  'mousemove',
                  'mouseout',
                  'click',
                  'touchstart',
                  'touchmove',
              ]) as (keyof HTMLElementEventMap)[],
        // The HTML tooltip gets only the chart, so it reads the palette and the unit off the
        // options.
        seriesPalette: theme.series,
        seriesShortNames: legend,
        ...valueUnitOption(unit),
        // Hover finds the nearest category slot, so near-zero values can be hit from the slot's
        // full width.
        interaction: {
            mode: 'index' as const,
            intersect: false,
            axis: (horizontal ? 'y' : 'x') as 'x' | 'y',
        },
        plugins: {
            legend: { display: false },
            hoverGuide: { color: theme.muted },
            layoutReport: { onLayout: rows ? reportLayout : undefined },
            landing: { kind: landsOn },
            seriesFocus: { onFocus },
            tooltip: {
                enabled: false,
                external: htmlTooltip,
            },
        },
        indexAxis: (horizontal ? 'y' : 'x') as 'x' | 'y',
        layout: { padding: spark ? 4 * scale : 0 },
        scales: spark ? sparkScales : readableScales,
    };
};
