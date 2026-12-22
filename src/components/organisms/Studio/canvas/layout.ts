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
 * The whiteboard's geometry: cells, card footprints and the "what does this
 * card read as" helpers. rows.ts holds the rows the cards sit in. Pure functions and
 * constants — no React, no DOM.
 *
 * Whiteboard cells ARE the pattern cells. Their px size is fluid (GRID_CELL
 * scaled by the root font-size — see useGridCell), so cards keep their
 * proportions against rem-sized content on any screen. Every card spans an
 * exact number of cells per kind, so its edges always land on grid lines.
 */

// Cells kept clear between cards.
export const GAP = 1;

// The rows of the smallest table card: one body row, a one-line title and
// one-line source, no caption.
const TABLE_ROWS_MIN = tableRows({
    widget: { title: '', columns: [''], rows: [['']] },
    widthCells: TABLE_WIDTH_DEFAULT,
});

// Card footprints in cells: the corner grip takes every width between min and
// max of the widget's kind, and widthRange gives the width a card may take in
// its current view. A fresh card takes the size spawnSpan gives it, which
// starts charts and notes at their default width.
//
// Every card reports the rows its content needs and the heights it can take
// (its FitReport's `flex`), and its grip moves within those. A stat card's
// grip reaches `key_number.h`, or its need when that is taller. A chart's own
// band (chartFit's flexRows) bounds its height, so `chart.h` sets no bound.
// `table.h` is the floor of a table view, the smallest table card (TABLE_ROWS_MIN).
// The default heights serve cards placed without spawnSpan's estimate, such as
// the showcase, and an empty table.
//
// A stat card's height is its content's, measured by KeyNumberCard: 32 of
// padding, the title, the 20 gap under it, the number at about 27, 6, the
// caption, another 20, then the foot. Nothing in the card is cut or clipped
// with an ellipsis, so a narrower card wraps onto more lines and takes more
// rows, and a wider one gives them back.
//
// Its width runs from 12 cells to 26. At 12 cells (240 px at rem(20) a cell)
// the content column is 206 px. The longest compacted numbers ("27.09%",
// "274.47", "22.9B") take about 100 px at 28 px type, the title wraps
// beside the card's controls, the caption wraps under the number, and the
// source name wraps beside the Built with mark (CardChrome.module.scss). Under
// KEY_NUMBER_ONE_LINE_W the line for what the data leaves out wraps too.
// At 20 cells (400 px), the showcase's width, the longest source name we
// carry ("World Bank International Debt Statistics (IDS)") fits on one line
// beside the mark, and a title up to rem(280), about 38 characters at
// 14 px / 500, stays on one line (.cardStat .cardTitle). With a one-line
// caption the card comes to eight rows, and each further title line adds most
// of a row. On the canvas a key number starts at the width spawnSpan gives it, and
// its placeholder at the width keyNumberSpan gives its title.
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

// The width a key number starts at, so that three and their gaps fit on a
// 46-cell line. One whose text wraps much more there starts at
// KEY_NUMBER_ONE_LINE_W (keyNumberWidth).
export const KEY_NUMBER_START_W = 14;

// Rows of empty space a table or a note may carry at its foot over what its
// content needs, so the bottoms of a row can line up.
export const CONTENT_PAD = 3;

// A one-series line chart's sparkline width, and how far past a width
// boundary the grip must go before the card switches form.
export const SPARK_W = 10;
export const SNAP_HYSTERESIS = 2;

// The cells vertical bars take beyond one per category to stay readable.
const BARS_EXTRA = 6;
const BARS_MIN_MOST = 34; // the most cells vertical bars are given as their narrowest width

// Card-type filter tab → widget kind; everything else on the sheet fades down.
export const FILTER_KIND: Record<string, Widget['kind']> = {
    stats: 'key_number',
    charts: 'chart',
    tables: 'table',
    notes: 'text',
};

export type Rect = { col: number; row: number; w: number; h: number };

// A placed card as drawn. The slot carries its widget's data, so a card taken
// off the canvas (`leaving`) can keep rendering while it fades out.
export type Slot = Rect & { z: number; widget: Widget; leaving?: boolean };
export type Slots = Record<string, Slot>;

// How long a replaced card lingers while fading (matches the CSS opacity
// transition, with margin).
export const LEAVE_MS = 400;
// How long a card that came in an outline's place is marked as landed. The wipe
// that uncovers its content takes 420 ms (Card and TableCard's styles).
export const WIPE_MS = 500;
// How long a placeholder keeps its place once `coming` lists it no more. The
// frame that creates a card ends its placeholder, and the canvas shows the card
// from a later one, which the harness sends after a write to its store.
export const LAND_MS = 200;

export const clamp = (value: number, min: number, max: number) =>
    Math.min(Math.max(value, min), max);

// Cards always keep GAP cells of air between each other.
export const tooCloseRects = (a: Rect, b: Rect) =>
    !(
        a.col >= b.col + b.w + GAP ||
        b.col >= a.col + a.w + GAP ||
        a.row >= b.row + b.h + GAP ||
        b.row >= a.row + a.h + GAP
    );

// --- What a card reads as -----------------------------------------------------

// How the card's data is currently visualised (the menu's type switcher).
export type CardView = 'chart-bar' | 'chart-line' | 'chart-table';

// The kind a card currently READS as: its API kind, unless the switcher has
// re-visualised it (a chart shown as a table filters as a table, and vice
// versa). Filters and the dynamic tabs go by this, not the raw kind.
export const effectiveKind = (widget: Widget, view?: CardView): Widget['kind'] => {
    if (widget.kind === 'key_number' || widget.kind === 'text' || !view) {
        return widget.kind;
    }

    return view === 'chart-table' ? 'table' : 'chart';
};

// The chartable form of a card's data: itself for charts, derived for
// tables, null when it can't chart (no varying dimension to label bars with).
// A table's chart is derived once per widget, so a card that keys on its
// chart's identity (ChartCard's measuring token) sees the same object on
// every render.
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

// The table a card in a table view shows: the widget itself, or a chart's
// data as a table. A chart's table is derived once per widget, as
// chartSourceOf derives a table's chart, so TableCard's measuring token and
// its display table hold across renders.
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

// The card's current view: null = no switcher (a lone number, a note, or a
// table whose data can't chart); otherwise the user's pick or the
// natural default. A line needs at least two points — a saved 'chart-line'
// on one-point data falls back to bars.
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

// --- Heights ------------------------------------------------------------------

type ResolvedView = Pick<ReturnType<typeof resolveCardView>, 'view' | 'chartSource'>;

// The heights in cells a fresh card's estimate may take in its current view,
// by the kind it reads as. The minimum is its kind's (a chart shown as a table
// takes a table's floor, and a table shown as a chart a chart's) and the
// maximum is FITTED_ROWS_MAX.
export const heightRange = (
    widget: Widget,
    view: CardView | null,
): { min: number; max: number } => ({
    min: SPAN_MIN[effectiveKind(widget, view ?? undefined)].h,
    max: FITTED_ROWS_MAX,
});

// The width a key number starts at, given the rows it takes at each width. It is
// the wider one when the card would stand more than a row taller at the narrow
// one.
const keyNumberWidth = (rowsAt: (w: number) => number): number =>
    rowsAt(KEY_NUMBER_START_W) > rowsAt(KEY_NUMBER_ONE_LINE_W) + 1
        ? KEY_NUMBER_ONE_LINE_W
        : KEY_NUMBER_START_W;

// The footprint a key number titled `title` starts at, with one line each of
// caption and source. Its placeholder holds it. The card starts at the width its
// own caption and source call for (spawnSpan), and a card that takes a
// placeholder's place keeps the placeholder's width.
export const keyNumberSpan = (title: string): { w: number; h: number } => {
    const rowsAt = (widthCells: number) => keyNumberRows({ title, widthCells });
    const w = keyNumberWidth(rowsAt);

    return { w, h: rowsAt(w) };
};

// A note's body: 12 px at line height 1.2, no wider than 243 px, 16 px under
// the title (.textInner and .textBody in Card.module.scss).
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

// A table's display table, built once per widget, since Tidy asks for a
// table's height at many widths.
const tableDisplays = new WeakMap<TableWidget, TableDisplay>();

const displayOf = (table: TableWidget): TableDisplay => {
    let display = tableDisplays.get(table);

    if (!display) {
        display = tableDisplay(table);
        tableDisplays.set(table, display);
    }

    return display;
};

// The height in cells a card is estimated to need at `w` cells wide, from its
// content alone, ignoring its measured height and any shape the reader gave
// it. An empty table keeps the default height.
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

// The heights a card can take at a width, and the one it takes by itself.
export type Band = { min: number; max: number; ideal: number };

// A key number's or a note's band at a height, by the pad each may carry.
export const smallBand = (kind: Widget['kind'], rows: number): Band => ({
    min: rows,
    max: kind === 'key_number' ? Math.max(SPAN_MAX.key_number.h, rows) : rows + CONTENT_PAD,
    ideal: rows,
});

// The band a card is estimated to report at `w` cells wide (its FitReport's
// `flex`). A table goes no lower than the rows it shows.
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

// The footprint a fresh card spawns at, estimated from its content so the
// measured fit that follows moves it by a cell or two at most. A key number
// takes keyNumberWidth's width. A table view takes the width its columns need,
// from the default width to the table's widest, and an empty table the
// default. Every other card takes its kind's default width, or the least its
// view reads at when that is more (widthRange).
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

// The share of its start width a chart or table keeps when a line is short of
// room.
export const LEAST_WIDTH_SHARE = 0.85;

// A key number or a note.
export const isSmallKind = (kind: Widget['kind']) => kind === 'key_number' || kind === 'text';

// --- Widths and the sparkline -------------------------------------------------

// Whether a card in this view may be a sparkline, which a line view of exactly
// one series may unless the card is `noted`. A noted card holds a saved note,
// which only the readable card's foot shows.
const sparkCapable = (widget: Widget, view: CardView | null, noted: boolean): boolean =>
    !noted && view === 'chart-line' && chartSourceOf(widget)?.series.length === 1;

// The widths in cells a card reads in its current view. Vertical bars need a
// cell per category and some room besides. A one-series line chart may also
// be a sparkline at SPARK_W, under this range (isSparkline).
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

// The narrowest width Tidy gives a card: its minimum, and for a key number no
// less than KEY_NUMBER_START_W.
export const tidyFloor = (widget: Widget, view: CardView | null): number => {
    const { min } = widthRange(widget, view);

    return widget.kind === 'key_number' ? Math.max(min, KEY_NUMBER_START_W) : min;
};

// Whether the card draws as a sparkline at `w` cells, which a one-series line
// view without a note does when narrower than its readable width. A `w` of 0
// means the caller does not know the width, and draws the readable card.
export const isSparkline = (
    widget: Widget,
    view: CardView | null,
    w: number,
    noted: boolean,
): boolean => sparkCapable(widget, view, noted) && w > 0 && w < widthRange(widget, view).min;

// The width the grip gives a card when the pointer asks for `requested`
// cells, from the card's width `from`. No width lies between the sparkline
// and the readable minimum: the readable card holds at its minimum until the
// pointer is SNAP_HYSTERESIS cells under it, then snaps to SPARK_W, and a
// sparkline holds until the pointer reaches the readable minimum. The two
// thresholds do not overlap, because `from` follows each result during a drag
// and an overlap would flip the form at one pointer position. A `noted` card
// holds at the readable minimum.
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
