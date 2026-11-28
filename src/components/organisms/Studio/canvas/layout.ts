// Relative .ts imports, so the node test runner loads this module as it is.
import {
    chartFromTable,
    type ChartWidget,
    tableFromChart,
    type TableWidget,
    type Widget,
} from '../../../../lib/chat/widgets.ts';
import { estimatedRows, FITTED_ROWS_MAX, plotShape } from '../../../../lib/studio/chartFit.ts';
import {
    TABLE_WIDTH_DEFAULT,
    tableDisplay,
    tableRows,
    tableWidthCells,
} from '../../../../lib/studio/tableFit.ts';

/**
 * The whiteboard's geometry: cells, card footprints, the free-spot search
 * and the "what does this card read as" helpers. Pure functions and
 * constants — no React, no DOM.
 *
 * Whiteboard cells ARE the pattern cells. Their px size is fluid (GRID_CELL
 * scaled by the root font-size — see useGridCell), so cards keep their
 * proportions against rem-sized content on any screen. Every card spans an
 * exact number of cells per kind, so its edges always land on grid lines.
 */

// Cells kept clear around auto-placed cards.
export const GAP = 1;
// The sheet has no fixed size — it grows with the content, right and down.
// MAX_COLS is only a distant sanity cap for the placement math.
export const MAX_COLS = 500;

// The rows of the smallest table card: one body row, a one-line title and
// one-line source, no caption.
const TABLE_ROWS_MIN = tableRows({
    widget: { title: '', columns: [''], rows: [['']] },
    widthCells: TABLE_WIDTH_DEFAULT,
});

// Card footprints in cells: cards SPAWN at the default size, and the corner
// grip takes every width between min and max of the widget's kind. The width
// a card may take in its current view is widthRange's.
//
// A stat card's grip takes its height from min to max, or up to the height
// its slot already has, and never below the rows its content needs (the
// slot's `need`, see gripRange and floorRange). Every other card has a
// DERIVED height (see heightIsDerived): the card reports the rows
// it needs and the slot takes them, between the minimum of the kind it reads
// as (effectiveKind) and FITTED_ROWS_MAX. A chart's own band (chartFit's
// flexRows) bounds its height, so `chart.h` bounds nothing. `table.h` is the
// floor of a table view, the smallest table card (TABLE_ROWS_MIN). A fresh
// chart or table takes the height its content is estimated to need
// (spawnSpan); their default h serves cards placed without that estimate,
// such as the showcase.
//
// A stat card's height is budgeted, not guessed (QA-28). At rem(20) a cell,
// its column needs: 32 padding, the title, the 20 gap under it, the number
// at ~27, 6, the caption, then the 16 gap and the source line. The card
// hides its overflow, and that source line was the piece falling off the
// bottom.
//
// So the card is wide rather than tall (QA-25). The source name only has
// `width - 122` to live on — the padding, the "Built with" mark that never
// shrinks, and the icon column — and at 260px that was 138px a line, which
// truncated most names. At 400px it is 278px: the longest name we carry
// ("World Bank International Debt Statistics (IDS)") fits on one line, the
// title stops wrapping too (see .cardStat .cardTitle), and the column comes
// to ~162px, which is what nine cells (180) hold — the leftover gathers
// above the source line, which is pinned to the bottom, so every cell of
// slack shows up there as a hole.
//
// The grip starts there rather than lower: a card whose title and source
// both wrap runs to ~190px and can be dragged taller.
export const SPAN_DEFAULT: Record<Widget['kind'], { w: number; h: number }> = {
    key_number: { w: 20, h: 9 },
    chart: { w: 22, h: 14 },
    table: { w: TABLE_WIDTH_DEFAULT, h: 14 },
    text: { w: 14, h: 4 },
};

export const SPAN_MIN: Record<Widget['kind'], { w: number; h: number }> = {
    key_number: { w: 18, h: 9 },
    chart: { w: 16, h: 1 },
    table: { w: 16, h: TABLE_ROWS_MIN },
    text: { w: 10, h: 3 },
};

export const SPAN_MAX: Record<Widget['kind'], { w: number; h: number }> = {
    key_number: { w: 26, h: 13 },
    chart: { w: 34, h: FITTED_ROWS_MAX },
    table: { w: 34, h: FITTED_ROWS_MAX },
    text: { w: 24, h: FITTED_ROWS_MAX },
};

// Rows of empty space a table or a note may carry at its foot over what its
// content needs, so the bottoms of a row can line up.
export const CONTENT_PAD = 3;

// A one-series line chart's sparkline width, and how far past a width
// boundary the grip must go before the card switches form.
export const SPARK_W = 10;
export const SNAP_HYSTERESIS = 2;

// The cells vertical bars take beyond one per category to stay readable.
const BARS_EXTRA = 6;

// Card-type filter tab → widget kind; everything else on the sheet fades down.
export const FILTER_KIND: Record<string, Widget['kind']> = {
    stats: 'key_number',
    charts: 'chart',
    tables: 'table',
    notes: 'text',
};

export type Rect = { col: number; row: number; w: number; h: number };
export type Spot = { col: number; row: number };

// A placed card. The slot carries its widget's data, so a card taken off the
// canvas (`leaving`) can keep rendering while it fades out. `need` is the
// rows a stat card's content last measured at (useSlots' fitRows), the floor
// of its grip. It is live state, and the saved layout holds only col, row, w and h.
export type Slot = Rect & { z: number; widget: Widget; leaving?: boolean; need?: number };
export type Slots = Record<string, Slot>;

// How long a replaced card lingers while fading (matches the CSS opacity
// transition, with margin).
export const LEAVE_MS = 400;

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

// First free spot scanning left→right, top→bottom, from the very corner —
// the GAP cells of air apply BETWEEN cards (tooCloseRects), not to the
// edges. The sheet grows downward, so the row scan is open-ended.
export const findSpot = (w: number, h: number, taken: Rect[], cols: number): Spot => {
    const maxCol = Math.max(0, cols - w);

    for (let row = 0; row < 400; row++) {
        for (let col = 0; col <= maxCol; col++) {
            if (!taken.some((other) => tooCloseRects({ col, row, w, h }, other))) {
                return { col, row };
            }
        }
    }

    return { col: 0, row: 0 };
};

// Candidate offsets sorted by distance, precomputed once — the landing logic
// walks this list to find the nearest spot where a card actually fits.
const NEAR_OFFSETS: [number, number][] = (() => {
    const offsets: [number, number][] = [];

    for (let dy = -24; dy <= 24; dy++) {
        for (let dx = -24; dx <= 24; dx++) {
            offsets.push([dx, dy]);
        }
    }

    return offsets.sort((a, b) => a[0] * a[0] + a[1] * a[1] - (b[0] * b[0] + b[1] * b[1]));
})();

// Nearest spot to `desired` where a w×h card fits among `others` — walking
// the distance-sorted offsets means a landing hint never just vanishes; it
// slides to wherever the card can actually settle.
export const nearestSpot = (
    desired: Spot,
    w: number,
    h: number,
    others: Rect[],
    cols: number,
): Spot | null => {
    const maxCol = Math.max(0, cols - w);

    for (const [dx, dy] of NEAR_OFFSETS) {
        const col = desired.col + dx;
        const row = desired.row + dy;

        if (col < 0 || col > maxCol || row < 0) {
            continue;
        }

        if (!others.some((other) => tooCloseRects({ col, row, w, h }, other))) {
            return { col, row };
        }
    }

    return null;
};

// The live cards' rects, minus `exclude` — the geometry helpers work on
// plain lists; leaving cards are already gone as far as layout goes.
export const liveRects = (slots: Slots, exclude: string[] = []): Rect[] =>
    Object.entries(slots)
        .filter(([id, slot]) => !exclude.includes(id) && !slot.leaving)
        .map(([, slot]) => slot as Rect);

// Where a crowded card goes: the nearest spot that fits among `settled`, or,
// when nothing within nearestSpot's window does, the first clear row straight
// down. The second always exists (the sheet grows downward), so a card never
// stays on top of another.
export const settleSpot = (rect: Rect, settled: Rect[]): Spot => {
    const near = nearestSpot({ col: rect.col, row: rect.row }, rect.w, rect.h, settled, MAX_COLS);

    if (near) {
        return near;
    }

    let { row } = rect;

    for (;;) {
        const at = { ...rect, row };
        const crowding = settled.filter((other) => tooCloseRects(at, other));

        if (crowding.length === 0) {
            return { col: rect.col, row };
        }

        row = Math.max(...crowding.map((other) => other.row + other.h + GAP));
    }
};

// Post-move settling: anchors (and pinned cards) hold their ground, every
// other card that got crowded slides to its nearest fit. `movePinned`:
// pinned cards normally hold their ground (walls for a resize), but a card
// whose height is derived moves them when it grows to its content. Its
// height is not negotiable, so holding the pinned card would leave the two
// overlapping.
export const settleAround = (
    next: Slots,
    anchors: string[],
    pinnedIds: string[],
    movePinned = false,
): Slots => {
    const holds = (id: string) => anchors.includes(id) || (!movePinned && pinnedIds.includes(id));
    const settled: Rect[] = Object.entries(next)
        .filter(([id, s]) => !s.leaving && holds(id))
        .map(([, s]) => s);
    const others = Object.entries(next)
        .filter(([id, s]) => !s.leaving && !holds(id))
        .sort(([, a], [, b]) => a.row - b.row || a.col - b.col);

    for (const [id, s] of others) {
        if (settled.some((rect) => tooCloseRects(s, rect))) {
            next[id] = { ...s, ...settleSpot(s, settled) };
        }

        settled.push(next[id]!);
    }

    return next;
};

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

export const widgetTitle = (widget: Widget): string =>
    widget.kind === 'key_number' ? widget.label : widget.title;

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

// --- Whose height is derived --------------------------------------------------

type ResolvedView = Pick<ReturnType<typeof resolveCardView>, 'view' | 'chartSource'>;

// Whether the card's height follows its content: every card but a stat
// card, whose height is its kind's or the user's (its slot grows past that
// only to hold what it shows, see useSlots' fitRows). `view` is the resolved view
// (resolveCardView). A table whose data cannot chart has none and is derived
// all the same. Such a card reports its rows through `onFit`; nothing else
// sets its height.
export const heightIsDerived = (widget: Widget, view: CardView | null): boolean =>
    widget.kind === 'text' || widget.kind === 'table' || view !== null;

// Whether the user may set the card's height by its grip: a chart view whose
// plot holds a ratio (a line or vertical bars). The height is derived still,
// but from the card's own ratio, which a height asked of the card sets (see
// chartFit's shapeForRows). A ranking's rows and a table's rows are the
// content's. A stat card has no view, and its grip sets a height that is not
// derived (gripRange).
export const heightIsFree = (view: CardView | null, chartSource: ChartWidget | null): boolean =>
    view !== null &&
    view !== 'chart-table' &&
    chartSource !== null &&
    plotShape(chartSource, view === 'chart-line').kind === 'ratio';

// The heights in cells a card may take in its current view, by the kind it
// reads as. A chart shown as a table takes a table's floor, and a table shown
// as a chart a chart's. A stat card may reach FITTED_ROWS_MAX too, the room
// a long note or source line can need.
export const heightRange = (
    widget: Widget,
    view: CardView | null,
): { min: number; max: number } => {
    const kind = effectiveKind(widget, view ?? undefined);

    return {
        min: SPAN_MIN[kind].h,
        max:
            heightIsDerived(widget, view) || kind === 'key_number'
                ? FITTED_ROWS_MAX
                : SPAN_MAX[kind].h,
    };
};

// The heights a card's grip may set at grab. A stat card's fitted room is for
// its content alone, so its grip stops at the stat span, or at the height the
// card already has when a long note took it past that. Each grip step floors
// the range at the slot's need (floorRange).
export const gripRange = (
    widget: Widget,
    view: CardView | null,
    rows: number,
): { min: number; max: number } => {
    const range = heightRange(widget, view);
    const kind = effectiveKind(widget, view ?? undefined);

    return kind === 'key_number'
        ? { min: range.min, max: Math.max(SPAN_MAX[kind].h, rows) }
        : range;
};

// A stat card's grip range floored at the rows its content needs, so a grip
// step never takes it below its content, even when a narrower width has
// raised the need past the range taken at grab. Any other card's range stays
// as it is.
export const floorRange = (
    range: { min: number; max: number },
    { widget, need = 0 }: Pick<Slot, 'widget' | 'need'>,
): { min: number; max: number } =>
    widget.kind === 'key_number'
        ? { min: Math.max(range.min, need), max: Math.max(range.max, need) }
        : range;

// The footprint a fresh card spawns at, estimated from its content so the
// measured fit that follows moves it by a cell or two at most. A chart view
// takes the height its shape needs at the default width. A table view takes
// the width its columns need, from the default width to the table's widest,
// and the height its rows need at that width; an empty table keeps the
// default.
export const spawnSpan = (
    widget: Widget,
    { view, chartSource }: ResolvedView,
): { w: number; h: number } => {
    const span = SPAN_DEFAULT[widget.kind];
    const { min, max } = heightRange(widget, view);

    if (widget.kind === 'key_number' || widget.kind === 'text') {
        return span;
    }

    if (effectiveKind(widget, view ?? undefined) === 'table') {
        const table = tableOf(widget);

        if (table.columns.length === 0 || table.rows.length === 0) {
            return SPAN_DEFAULT.table;
        }

        const display = tableDisplay(table);
        const w = clamp(tableWidthCells(display), SPAN_DEFAULT.table.w, SPAN_MAX.table.w);

        return { w, h: clamp(tableRows({ widget: table, widthCells: w, display }), min, max) };
    }

    if (!chartSource) {
        return span;
    }

    return {
        w: span.w,
        h: clamp(estimatedRows(chartSource, view === 'chart-line', span.w), min, max),
    };
};

// --- Widths and the sparkline -------------------------------------------------

// Whether a card in this view may be a sparkline: a line view of exactly one
// series.
const sparkCapable = (widget: Widget, view: CardView | null): boolean =>
    view === 'chart-line' && chartSourceOf(widget)?.series.length === 1;

// The widths in cells a card reads in its current view. Vertical bars need a
// cell per category and some room besides. A one-series line chart may also
// be a sparkline at SPARK_W, under this range (isSparkline).
export const widthRange = (widget: Widget, view: CardView | null): { min: number; max: number } => {
    const kind = effectiveKind(widget, view ?? undefined);
    const chart = kind === 'chart' ? chartSourceOf(widget) : null;
    const max = SPAN_MAX[kind].w;

    if (chart && view === 'chart-bar' && !chart.horizontal) {
        return {
            min: Math.min(max, Math.max(SPAN_MIN.chart.w, chart.categories.length + BARS_EXTRA)),
            max,
        };
    }

    return { min: SPAN_MIN[kind].w, max };
};

// Whether the card draws as a sparkline at `w` cells: a one-series line view
// narrower than its readable width. A width of 0 is one the caller does not
// know, and draws the readable card.
export const isSparkline = (widget: Widget, view: CardView | null, w: number): boolean =>
    sparkCapable(widget, view) && w > 0 && w < widthRange(widget, view).min;

// The width the grip gives a card when the pointer asks for `requested`
// cells, from the card's width `from`. No width lies between the sparkline
// and the readable minimum: the readable card holds at its minimum until the
// pointer is SNAP_HYSTERESIS cells under it, then snaps to SPARK_W, and a
// sparkline holds until the pointer is SNAP_HYSTERESIS cells past SPARK_W.
export const snapWidth = (
    widget: Widget,
    view: CardView | null,
    requested: number,
    from: number,
): number => {
    const { min, max } = widthRange(widget, view);
    const readable = clamp(requested, min, max);

    if (!sparkCapable(widget, view)) {
        return readable;
    }

    if (isSparkline(widget, view, from)) {
        return requested >= SPARK_W + SNAP_HYSTERESIS ? readable : SPARK_W;
    }

    return requested <= min - SNAP_HYSTERESIS ? SPARK_W : readable;
};
