// Relative .ts imports, so the node test runner loads this module as it is.
import {
    chartFromTable,
    type ChartWidget,
    tableFromChart,
    type TableWidget,
    type TextWidget,
    type Widget,
} from '../../../../lib/chat/widgets.ts';
import { estimatedFlex, estimatedRows, FITTED_ROWS_MAX } from '../../../../lib/studio/chartFit.ts';
import { keyNumberFace } from '../../../../lib/studio/statFace.ts';
import {
    contentRows,
    KEY_NUMBER_ONE_LINE_W,
    keyNumberRows,
} from '../../../../lib/studio/statFit.ts';
import {
    CARD_INSET,
    CELL_PX,
    headPx,
    TABLE_ROWS_FLOOR,
    TABLE_WIDTH_DEFAULT,
    type TableDisplay,
    tableDisplay,
    tableRows,
    tableWidthCells,
} from '../../../../lib/studio/tableFit.ts';
import { wrappedLines } from '../../../../lib/studio/textFit.ts';

/**
 * The whiteboard's geometry, with no React and no DOM. Every card spans a whole number of pattern
 * cells, whose px size is fluid (useGridCell), so cards keep their proportions against rem-sized
 * content.
 */

export const GAP = 1;

const TABLE_ROWS_MIN = tableRows({
    widget: { title: '', columns: [''], rows: [['']] },
    widthCells: TABLE_WIDTH_DEFAULT,
});

// Card footprints in cells: the widths the grip allows per kind, and the default size. spawnSpan
// sizes a fresh card, so the default heights serve only cards placed without it, such as the
// showcase, and an empty table. A chart's height is bounded by its fit (flexRows in chartFit), not
// by `chart.h`.
//
// A stat card clips nothing, so a narrower one wraps onto more rows. At 12 cells the longest
// compacted numbers still fit at 28 px type. At 20 cells the longest source name fits on one line
// beside the mark.
export const SPAN_DEFAULT: Record<Widget['kind'], { w: number; h: number }> = {
    key_number: { w: 20, h: 9 },
    chart: { w: 22, h: 14 },
    table: { w: TABLE_WIDTH_DEFAULT, h: 14 },
    text: { w: 14, h: 4 },
};

export const SPAN_MIN: Record<Widget['kind'], { w: number; h: number }> = {
    key_number: { w: 12, h: 9 },
    chart: { w: 16, h: 1 },
    table: { w: 16, h: TABLE_ROWS_MIN },
    text: { w: 10, h: 3 },
};

export const SPAN_MAX: Record<Widget['kind'], { w: number; h: number }> = {
    key_number: { w: 26, h: 13 },
    chart: { w: 38, h: FITTED_ROWS_MAX },
    table: { w: 34, h: FITTED_ROWS_MAX },
    text: { w: 24, h: FITTED_ROWS_MAX },
};

// Three key numbers of this width and their gaps fit on a 46-cell line.
export const KEY_NUMBER_START_W = 14;

// Rows of empty space a table or a note may have at its foot, so the bottoms of a row can line up.
export const CONTENT_PAD = 3;

export const SPARK_W = 10;
export const SNAP_HYSTERESIS = 2;

const BARS_EXTRA = 6;
const BARS_MIN_MOST = 34; // the most cells vertical bars are given as their narrowest width

export const FILTER_KIND: Record<string, Widget['kind']> = {
    stats: 'key_number',
    charts: 'chart',
    tables: 'table',
    notes: 'text',
};

export type Rect = { col: number; row: number; w: number; h: number };

export type Slot = Rect & { z: number; widget: Widget; leaving?: boolean };
export type Slots = Record<string, Slot>;

// Longer than the CSS opacity transition it waits for.
export const LEAVE_MS = 400;
// Longer than the 420 ms wipe in the styles of Card and TableCard.
export const WIPE_MS = 500;
// How long a placeholder keeps its place once `coming` lists it no more. The frame that creates a
// card ends its placeholder, and the canvas shows the card from a later frame.
export const LAND_MS = 200;

export const clamp = (value: number, min: number, max: number) =>
    Math.min(Math.max(value, min), max);

export const tooCloseRects = (a: Rect, b: Rect) =>
    !(
        a.col >= b.col + b.w + GAP ||
        b.col >= a.col + a.w + GAP ||
        a.row >= b.row + b.h + GAP ||
        b.row >= a.row + a.h + GAP
    );

export type CardView = 'chart-bar' | 'chart-line' | 'chart-table';

// The kind a card reads as: its API kind, unless the switcher shows it another way. Filters and the
// dynamic tabs go by this.
export const effectiveKind = (widget: Widget, view?: CardView): Widget['kind'] => {
    if (widget.kind === 'key_number' || widget.kind === 'text' || !view) {
        return widget.kind;
    }

    return view === 'chart-table' ? 'table' : 'chart';
};

// The chartable form of a card's data, or null when it cannot chart. A table's chart is derived
// once per widget, so a card that keys on its chart's identity sees the same object on every
// render.
const tableCharts = new WeakMap<Widget, ChartWidget | null>();

export const chartSourceOf = (widget: Widget): ChartWidget | null => {
    if (widget.kind === 'chart') {
        return widget;
    }

    if (widget.kind !== 'table') {
        return null;
    }

    let chart = tableCharts.get(widget);

    if (chart === undefined) {
        chart = chartFromTable(widget);
        tableCharts.set(widget, chart);
    }

    return chart;
};

// Derived once per widget, so TableCard's measuring token and its display table last across
// renders.
const chartTables = new WeakMap<ChartWidget, TableWidget>();

export const tableOf = (widget: ChartWidget | TableWidget): TableWidget => {
    if (widget.kind === 'table') {
        return widget;
    }

    let table = chartTables.get(widget);

    if (!table) {
        table = tableFromChart(widget);
        chartTables.set(widget, table);
    }

    return table;
};

export const resolveCardView = (
    widget: Widget,
    picked: CardView | undefined,
): { view: CardView | null; choices: CardView[]; chartSource: ChartWidget | null } => {
    const chartSource = chartSourceOf(widget);

    if (!chartSource) {
        return { view: null, choices: [], chartSource: null };
    }

    const lineable = chartSource.categories.length > 1;
    const natural: CardView =
        widget.kind === 'table'
            ? 'chart-table'
            : widget.kind === 'chart' && widget.chartType === 'line'
              ? 'chart-line'
              : 'chart-bar';
    const raw = picked ?? natural;

    return {
        view: raw === 'chart-line' && !lineable ? 'chart-bar' : raw,
        choices: lineable
            ? ['chart-bar', 'chart-line', 'chart-table']
            : ['chart-bar', 'chart-table'],
        chartSource,
    };
};

type ResolvedView = Pick<ReturnType<typeof resolveCardView>, 'view' | 'chartSource'>;

export const heightRange = (
    widget: Widget,
    view: CardView | null,
): { min: number; max: number } => ({
    min: SPAN_MIN[effectiveKind(widget, view ?? undefined)].h,
    max: FITTED_ROWS_MAX,
});

const keyNumberWidth = (rowsAt: (w: number) => number): number =>
    rowsAt(KEY_NUMBER_START_W) > rowsAt(KEY_NUMBER_ONE_LINE_W) + 1
        ? KEY_NUMBER_ONE_LINE_W
        : KEY_NUMBER_START_W;

export const keyNumberSpan = (title: string): { w: number; h: number } => {
    const rowsAt = (widthCells: number) => keyNumberRows({ title, widthCells });
    const w = keyNumberWidth(rowsAt);

    return { w, h: rowsAt(w) };
};

const NOTE_TYPE = 12;
const NOTE_LINE = NOTE_TYPE * 1.2;
const NOTE_BODY_MAX = 243;
const NOTE_GAP = 16;

const noteRows = ({ title, body }: TextWidget, w: number): number => {
    const inner = w * CELL_PX - CARD_INSET;
    const lines = body
        .split('\n')
        .map((line) =>
            wrappedLines(line, Math.min(NOTE_BODY_MAX, inner), 300, NOTE_TYPE, 'anywhere'),
        )
        .reduce((sum, count) => sum + Math.max(1, count), 0);

    return contentRows(CARD_INSET + headPx(title, inner) + NOTE_GAP + lines * NOTE_LINE, CELL_PX);
};

// Built once per widget, since Tidy asks for a table's height at many widths.
const tableDisplays = new WeakMap<TableWidget, TableDisplay>();

const displayOf = (table: TableWidget): TableDisplay => {
    let display = tableDisplays.get(table);

    if (!display) {
        display = tableDisplay(table);
        tableDisplays.set(table, display);
    }

    return display;
};

export const estimatedHeight = (
    widget: Widget,
    { view, chartSource }: ResolvedView,
    w: number,
): number => {
    if (widget.kind === 'key_number') {
        return keyNumberRows({
            title: widget.label,
            widthCells: w,
            caption: keyNumberFace(widget).caption,
            info: widget.info,
        });
    }

    if (widget.kind === 'text') {
        return noteRows(widget, w);
    }

    const { min, max } = heightRange(widget, view);

    if (effectiveKind(widget, view ?? undefined) === 'table') {
        const table = tableOf(widget);

        return table.columns.length === 0 || table.rows.length === 0
            ? SPAN_DEFAULT.table.h
            : clamp(
                  tableRows({ widget: table, widthCells: w, display: displayOf(table) }),
                  min,
                  max,
              );
    }

    return chartSource
        ? clamp(estimatedRows(chartSource, view === 'chart-line', w), min, max)
        : SPAN_DEFAULT[widget.kind].h;
};

export type Band = { min: number; max: number; ideal: number };

export const smallBand = (kind: Widget['kind'], rows: number): Band => ({
    min: rows,
    max: kind === 'key_number' ? Math.max(SPAN_MAX.key_number.h, rows) : rows + CONTENT_PAD,
    ideal: rows,
});

export const estimatedBand = (widget: Widget, resolved: ResolvedView, w: number): Band => {
    const rows = estimatedHeight(widget, resolved, w);

    if (isSmallKind(widget.kind)) {
        return smallBand(widget.kind, rows);
    }

    const { view, chartSource } = resolved;

    if (chartSource && view !== 'chart-table') {
        const { min, max, ideal } = estimatedFlex(chartSource, view === 'chart-line', w);

        return {
            min,
            max: Math.min(max, FITTED_ROWS_MAX),
            ideal: Math.min(ideal, FITTED_ROWS_MAX),
        };
    }

    const table = widget.kind === 'chart' || widget.kind === 'table' ? tableOf(widget) : null;
    const total = table?.rows.length ?? 0;

    if (!table || total <= TABLE_ROWS_FLOOR) {
        return { min: rows, max: rows + CONTENT_PAD, ideal: rows };
    }

    const whole = tableRows({
        widget: table,
        widthCells: w,
        display: displayOf(table),
        shown: total,
    });

    return { min: rows, max: clamp(whole, rows, FITTED_ROWS_MAX), ideal: rows };
};

export const spawnSpan = (widget: Widget, resolved: ResolvedView): { w: number; h: number } => {
    let { w } =
        widget.kind === 'key_number'
            ? { w: keyNumberWidth((at) => estimatedHeight(widget, resolved, at)) }
            : SPAN_DEFAULT[widget.kind];

    if (
        (widget.kind === 'chart' || widget.kind === 'table') &&
        effectiveKind(widget, resolved.view ?? undefined) === 'table'
    ) {
        const table = tableOf(widget);

        w =
            table.columns.length === 0 || table.rows.length === 0
                ? SPAN_DEFAULT.table.w
                : clamp(tableWidthCells(displayOf(table)), SPAN_DEFAULT.table.w, SPAN_MAX.table.w);
    }

    const { min, max } = widthRange(widget, resolved.view);

    w = clamp(w, min, max);

    return { w, h: estimatedHeight(widget, resolved, w) };
};

export const LEAST_WIDTH_SHARE = 0.85;

export const isSmallKind = (kind: Widget['kind']) => kind === 'key_number' || kind === 'text';

// Whether a card in this view may be a sparkline. A noted card may not, because only the readable
// card's foot shows its saved note.
const sparkCapable = (widget: Widget, view: CardView | null, noted: boolean): boolean =>
    !noted && view === 'chart-line' && chartSourceOf(widget)?.series.length === 1;

export const widthRange = (widget: Widget, view: CardView | null): { min: number; max: number } => {
    const kind = effectiveKind(widget, view ?? undefined);
    const chart = kind === 'chart' ? chartSourceOf(widget) : null;
    const max = SPAN_MAX[kind].w;

    if (chart && view === 'chart-bar' && !chart.horizontal) {
        return {
            min: clamp(chart.categories.length + BARS_EXTRA, SPAN_MIN.chart.w, BARS_MIN_MOST),
            max,
        };
    }

    return { min: SPAN_MIN[kind].w, max };
};

export const tidyFloor = (widget: Widget, view: CardView | null): number => {
    const { min } = widthRange(widget, view);

    return widget.kind === 'key_number' ? Math.max(min, KEY_NUMBER_START_W) : min;
};

// Whether the card draws as a sparkline at `w` cells. A `w` of 0 means the caller does not know the
// width, and draws the readable card.
export const isSparkline = (
    widget: Widget,
    view: CardView | null,
    w: number,
    noted: boolean,
): boolean => sparkCapable(widget, view, noted) && w > 0 && w < widthRange(widget, view).min;

// The width the grip gives a card when the pointer asks for `requested` cells, from its width
// `from`. No width lies between the sparkline and the readable minimum. The two thresholds do not
// overlap, because `from` follows each result during a drag and an overlap would flip the form at
// one pointer position.
export const snapWidth = (
    widget: Widget,
    view: CardView | null,
    requested: number,
    from: number,
    noted: boolean,
): number => {
    const { min, max } = widthRange(widget, view);
    const readable = clamp(requested, min, max);

    if (!sparkCapable(widget, view, noted)) {
        return readable;
    }

    if (isSparkline(widget, view, from, noted)) {
        return requested >= min ? readable : SPARK_W;
    }

    return requested <= min - SNAP_HYSTERESIS ? SPARK_W : readable;
};
