/**
 * How tall a chart card is. The height follows the chart's shape: a ranking
 * of horizontal bars gives every category one row pitch, and every other
 * chart holds its plot box at a ratio against its own width. The card's own
 * ratio or pitch, kept with the conversation, sits inside a band, and a
 * height asked of the card turns into the shape that gives it
 * (shapeForRows). A one-series line chart narrower than its readable width
 * is a sparkline, whose plot is a fixed number of cells. The card adds its
 * own chrome (title, legend, source line) and takes the sum in whole cells.
 *
 * Every length here is either a count of cells or a px figure that scales
 * with the cell, so a card's height in cells is the same at every window
 * width. `scale` is the cell over the 20 px design cell, as in the chart
 * options.
 */

import type { ChartWidget } from '../chat/widgets';
import { footPx } from './footFit.ts';
import { legendLabels } from './seriesLabels.ts';
import { CARD_INSET, CELL_PX, headPx } from './tableFit.ts';
import { textWidth, wrappedLines } from './textFit.ts';

/** Cells of plot height one category takes in a ranking, by default. */
export const ROW_PITCH = 1;

/** The band of a ranking's row pitch in cells, 16 to 28 px at the design
 *  cell. */
export const PITCH_MIN = 0.8;
export const PITCH_MAX = 1.4;

/** A ranking bar's thickness in px at scale 1. */
export const BAR_THICKNESS = 12;

/** The share of the plot's width a ranking's category names may take. */
export const GUTTER_SHARE = 0.34;

/** Width over height of the plot box of a line or vertical bar chart, until
 *  the user sets the card's own. */
export const PLOT_RATIO = 16 / 9;

/** The band of a plot's ratio, from the tallest plot to the flattest. */
export const RATIO_MIN = 5 / 4;
export const RATIO_MAX = 3;

/** A sparkline's plot height in cells. */
export const SPARK_PLOT_ROWS = 3;

/** The tallest a fitted card may be, in cells. */
export const FITTED_ROWS_MAX = 60;

/** Cells a ranking card may fall short of its need before it takes another
 *  cell, so a card that needs 20.03 cells is a 20-cell card. */
export const FIT_SLACK = 0.1;

/** Cells a ranking card that already has a height may fall short of its need
 *  and keep it. A height up to a whole cell over the need is kept too. */
export const KEEP_SHORTFALL = 0.2;

/** Cells a ratio card that already has a height may sit from its need, on
 *  either side, and keep it. That is half a cell, plus the same tenth of noise
 *  the ranking's band allows. */
export const KEEP_DISTANCE = 0.6;

/** The card's two 1 px borders along one axis, as a share of the cell: 2 px
 *  at the 20 px design cell. The drawn borders stay 1 px at every cell size,
 *  so counting their px would tie the height in cells to the window's width. */
export const CARD_BORDERS = 0.1;

/** Lines a category name may run to in a plot too short for all it needs, and
 *  the line height Chart.js gives each as a multiple of the font size. */
export const LABEL_LINES = 2;
export const LABEL_LINE_HEIGHT = 1.2;

/** The axis label type in px. Left unrounded, so it scales with the cell. */
export const labelFontSize = (scale: number): number => 8 * scale;

/** The design cell in px, which `scale` is measured against. */
const DESIGN_CELL = 20;

/** The px kept between two names of more than LABEL_LINES lines, so each reads
 *  as its own block. */
const LABEL_GAP = 4;

/** The least pitch, in cells, of a ranking whose longest name runs to `lines`
 *  lines. It holds them all, so autoSkip keeps every name. */
export const pitchFloor = (lines: number): number => {
    const gap = lines > LABEL_LINES ? LABEL_GAP : 0;

    return Math.max(PITCH_MIN, (lines * LABEL_LINE_HEIGHT * labelFontSize(1) + gap) / DESIGN_CELL);
};

const clampTo = (value: number, min: number, max: number): number =>
    Math.min(Math.max(value, min), max);

/** A ratio inside the band. A stored ratio is clamped when read and before
 *  it is stored, so a stored ratio flatter than the band grows on open. */
export const clampRatio = (ratio: number): number => clampTo(ratio, RATIO_MIN, RATIO_MAX);

/** A row pitch inside the band, floored at `floor` (pitchFloor), which may
 *  pass the band's top. */
export const clampPitch = (pitch: number, floor = PITCH_MIN): number =>
    clampTo(pitch, Math.max(PITCH_MIN, floor), Math.max(PITCH_MAX, floor));

export type PlotShape =
    | { kind: 'rows'; rows: number; pitch: number }
    | { kind: 'ratio'; ratio: number }
    | { kind: 'spark' };

/** A sparkline's plot is SPARK_PLOT_ROWS cells whatever the width. */
export const SPARK_SHAPE: PlotShape = { kind: 'spark' };

type Shaped = Pick<ChartWidget, 'categories' | 'horizontal'>;

/** The plot's shape for a chart and its view. The bar view of a horizontal
 *  chart is rows at the card's own pitch, and a line or vertical bars take
 *  the card's own ratio. Each defaults when unset and is clamped to its
 *  band. */
export const plotShape = (
    chart: Shaped,
    line: boolean,
    ratio = PLOT_RATIO,
    pitch = ROW_PITCH,
): PlotShape =>
    chart.horizontal && !line
        ? { kind: 'rows', rows: chart.categories.length, pitch: clampPitch(pitch) }
        : { kind: 'ratio', ratio: clampRatio(ratio) };

/** The plot box's height in px. `band` is the height Chart.js gives the
 *  value axis under the bars of a ranking. A ratio plot and a sparkline
 *  ignore it. */
export const plotHeight = (
    shape: PlotShape,
    { plotWidth, band, cell }: { plotWidth: number; band: number; cell: number },
): number => {
    if (shape.kind === 'rows') {
        return shape.rows * shape.pitch * cell + band;
    }

    return shape.kind === 'ratio' ? plotWidth / shape.ratio : SPARK_PLOT_ROWS * cell;
};

/** The card's height in whole cells, from its chrome and plot heights in px.
 *  A ranking and a sparkline round up, less the slack, so no row falls below
 *  its pitch. A ratio plot rounds to the nearest cell. `current` is the height the card
 *  has now: one that already fits is kept, so a card whose need sits on a
 *  rounding boundary holds its saved height wherever it is opened. */
export const fittedRows = ({
    chrome,
    plot,
    cell,
    shape,
    current,
}: {
    chrome: number;
    plot: number;
    cell: number;
    shape: PlotShape;
    current?: number;
}): number => {
    const need = (chrome + plot) / cell;

    if (shape.kind !== 'ratio') {
        const fits = current != null && need - KEEP_SHORTFALL <= current && current < need + 1;

        return fits ? current : Math.ceil(need - FIT_SLACK);
    }

    return current != null && Math.abs(current - need) <= KEEP_DISTANCE
        ? current
        : Math.round(need);
};

/** What a card measured besides its shape, in px: its chrome, the plot's
 *  width, the value-axis band under a ranking's rows, and the cell. */
export type PlotMetrics = { chrome: number; plotWidth: number; band: number; cell: number };

const fitOf = (shape: PlotShape, metrics: PlotMetrics): number =>
    fittedRows({
        chrome: metrics.chrome,
        plot: plotHeight(shape, metrics),
        cell: metrics.cell,
        shape,
    });

/** The heights in cells a shape's card can take at its width, from the
 *  flattest ratio or the least pitch to the tallest ratio or the greatest
 *  pitch, and the height at the default shape. They come from the band ends
 *  with fittedRows' rounding and do not depend on the height the card has, so
 *  levelling a row cannot feed back into it. A sparkline has one height.
 *  `floor` is the ranking's least pitch (pitchFloor). */
export const flexRows = (
    shape: PlotShape,
    metrics: PlotMetrics,
    floor = PITCH_MIN,
): { min: number; max: number; ideal: number } => {
    if (shape.kind === 'ratio') {
        return {
            min: fitOf({ kind: 'ratio', ratio: RATIO_MAX }, metrics),
            max: fitOf({ kind: 'ratio', ratio: RATIO_MIN }, metrics),
            ideal: fitOf({ kind: 'ratio', ratio: PLOT_RATIO }, metrics),
        };
    }

    if (shape.kind === 'rows') {
        const at = (pitch: number) => fitOf({ ...shape, pitch: clampPitch(pitch, floor) }, metrics);

        return { min: at(floor), max: at(PITCH_MAX), ideal: at(ROW_PITCH) };
    }

    const rows = fitOf(shape, metrics);

    return { min: rows, max: rows, ideal: rows };
};

/** The shape that makes the card `rows` cells tall, clamped to its band. It
 *  is a ratio whose plot fills what the chrome leaves, or the pitch that puts
 *  the need in the middle of the ranking's rounding step. For every `rows` in
 *  flexRows' range, the fit of the shape returned is `rows`. A height past
 *  either end gives that end's shape. A sparkline has no other shape. */
export const shapeForRows = (
    shape: PlotShape,
    rows: number,
    metrics: PlotMetrics,
    floor = PITCH_MIN,
): PlotShape => {
    const { chrome, plotWidth, band, cell } = metrics;

    if (shape.kind === 'ratio') {
        const plot = rows * cell - chrome;

        return { kind: 'ratio', ratio: plot > 0 ? clampRatio(plotWidth / plot) : RATIO_MAX };
    }

    if (shape.kind === 'rows') {
        if (shape.rows === 0) {
            return shape;
        }

        // fittedRows takes ceil(need - FIT_SLACK), so the need for `rows`
        // runs over (rows - 1 - FIT_SLACK, rows - FIT_SLACK]. Aim at its middle.
        const need = rows - FIT_SLACK - 0.5;

        return {
            ...shape,
            pitch: clampPitch((need * cell - chrome - band) / (shape.rows * cell), floor),
        };
    }

    return shape;
};

// What a card measures once it mounts, in px at the design cell: the card's
// 16 px gap (Card.module.scss) on either side of the plot, and a legend's 10 px
// type at line height 1.3, its 10 px swatch 4 px before the name, its entries'
// least width and its 10 px gaps (ChartCard.module.scss). The band is the value
// axis and its name under a ranking, as Chart.js lays them out.
const CARD_GAP = 16;
const LEGEND_TYPE = 10;
const LEGEND_LINE = LEGEND_TYPE * 1.3;
const LEGEND_MARK = 10 + 4;
const LEGEND_GAP = 10;
const LEGEND_ENTRY_MIN = 120;
const BAND_BUDGET = 2.7;

type Estimated = Shaped & Pick<ChartWidget, 'title' | 'series' | 'info'>;

// A legend's height with its gap. An entry is as wide as its name, up to half
// the legend, and rows fill in order. A legend whose names each fit one line is
// budgeted as one row.
const legendPx = (series: Estimated['series'], inner: number): number => {
    const most = (inner - LEGEND_GAP) / 2;
    const rows: { width: number; lines: number }[] = [];

    for (const name of legendLabels(series.map(({ label }) => label))) {
        const natural = LEGEND_MARK + textWidth(name, 400, LEGEND_TYPE);
        const width = Math.min(Math.max(natural, LEGEND_ENTRY_MIN), most);
        const lines = wrappedLines(name, most - LEGEND_MARK, 400, LEGEND_TYPE, 'anywhere');
        const row = rows.at(-1);

        if (row && row.width + LEGEND_GAP + width <= inner) {
            row.width += LEGEND_GAP + width;
            row.lines = Math.max(row.lines, lines);
        } else {
            rows.push({ width, lines });
        }
    }

    if (rows.every(({ lines }) => lines <= 1)) {
        return LEGEND_LINE + CARD_GAP;
    }

    return (
        rows.reduce((sum, { lines }) => sum + lines * LEGEND_LINE, 0) +
        (rows.length - 1) * LEGEND_GAP +
        CARD_GAP
    );
};

// The least pitch a chart is estimated to take as a ranking, from the lines
// its longest name needs in the gutter.
const estimatedFloor = ({ categories }: Estimated, widthCells: number): number => {
    const gutter = (widthCells * CELL_PX - CARD_INSET) * GUTTER_SHARE;

    return pitchFloor(
        Math.max(1, ...categories.map((name) => wrappedLines(name, gutter, 700, labelFontSize(1)))),
    );
};

const estimatedMetrics = (
    { title, info, series }: Estimated,
    shape: PlotShape,
    widthCells: number,
): PlotMetrics => {
    const inner = widthCells * CELL_PX - CARD_INSET;
    const legend = shape.kind === 'ratio' && series.length > 1 ? legendPx(series, inner) : 0;
    const chrome = CARD_INSET + headPx(title, inner) + legend + 2 * CARD_GAP + footPx(info, inner);

    return {
        chrome: chrome / CELL_PX,
        plotWidth: inner / CELL_PX,
        band: BAND_BUDGET,
        cell: 1,
    };
};

/** The heights a fresh card is estimated to take at a width (flexRows): the
 *  same rules over the estimates, before anything is measured. */
export const estimatedFlex = (chart: Estimated, line: boolean, widthCells: number) => {
    const shape = plotShape(chart, line);
    const floor = shape.kind === 'rows' ? estimatedFloor(chart, widthCells) : PITCH_MIN;

    return flexRows(shape, estimatedMetrics(chart, shape, widthCells), floor);
};

/** The height in cells a fresh card spawns at, its default shape's, so the
 *  measured fit moves the card by a cell or two at most. */
export const estimatedRows = (chart: Estimated, line: boolean, widthCells: number): number =>
    estimatedFlex(chart, line, widthCells).ideal;

/**
 * A category name set in the label gutter: whole while it fits, broken at
 * words into the lines it needs when it does not. Past `limit` lines the last
 * one is cut with an ellipsis. `fits` reports whether a string fits the gutter
 * in the label type.
 */
export const wrapLabel = (
    label: string,
    fits: (text: string) => boolean,
    limit = Infinity,
): string | string[] => {
    if (fits(label)) {
        return label;
    }

    const lines: string[] = [];

    for (const word of label.split(' ')) {
        const line = lines.at(-1);

        if (line !== undefined && fits(`${line} ${word}`)) {
            lines[lines.length - 1] = `${line} ${word}`;
        } else {
            lines.push(word);
        }
    }

    if (lines.length > limit) {
        let last = lines.splice(limit - 1).join(' ');

        while (last.length > 1 && !fits(`${last}…`)) {
            last = last.slice(0, -1);
        }

        lines.push(`${last.trimEnd()}…`);
    }

    return lines.length > 1 ? lines : lines[0]!;
};
