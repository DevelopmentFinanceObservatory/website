/**
 * The table card's display table and its size before anything is measured.
 *
 * `tableDisplay` builds what a table card shows from its widget, once for
 * every caller, so the width a fresh card spawns at is the width of the text
 * the card renders. `tableWidthCells` and `tableRows` estimate the card's
 * width and height in grid cells from that text, with Outfit's advance widths
 * (`outfitAdvances.ts`) at the card's type sizes. They err wide and tall: a
 * cell too many shows a little white space and a cell too few a scrollbar.
 *
 * Every px figure is at the 20 px design cell (a 16 px root), as the card's
 * rem sizes are, so the cell counts hold at every window width. The figures
 * mirror `TableCard.module.scss`, `Card.module.scss` and
 * `CardChrome.module.scss` (the foot, in `footFit.ts`). A change to one
 * changes the other.
 */

import type { CardData, TableWidget } from '../chat/widgets.ts';
import { footPx } from './footFit.ts';
import { type Figure, shownUnit } from './statFace.ts';
import {
    cellText,
    cellValue,
    repeatedNames,
    type TableCell,
    tableView,
    type TableUnit,
    type TableView,
} from './tableView.ts';
import { textWidth, wrappedLines } from './textFit.ts';

/** The design cell in px. */
export const CELL_PX = 20;

/** The width in cells a table spawns at by default, and the width a table
 *  that does not fit it is transposed to fit. Layout's `SPAN_DEFAULT.table.w`
 *  takes this value. */
export const TABLE_WIDTH_DEFAULT = 22;

/** Body rows a table shows until a reader picks another count. A longer
 *  table has a "Show all" control. */
export const TABLE_ROWS_COLLAPSED = 10;

/** The fewest body rows a table's grip shows. A table with no more rows
 *  than this shows them all and has one height. */
export const TABLE_ROWS_FLOOR = 3;

/** The widest a header label runs before it wraps, in px: the label and its
 *  sort arrow together. */
export const HEADER_LABEL_MAX = 84;

/** The widest a body row's label runs in the held first column or the names
 *  column, in px, before it wraps. It is 56% of the narrowest table card's table
 *  (SPAN_MIN.table.w, 286 px inside the card), so the value columns keep
 *  the rest of every card. */
export const ROW_LABEL_MAX = 160;

// Type: 10 px Outfit in the table at line height 1.3, and the caption at 1.35.
// The title is weight 500 at 14 px, line height 1.2.
const TABLE_TYPE = 10;
const TABLE_LINE = 13;
const CAPTION_LINE = 13.5;
const TITLE_WEIGHT = 500;
const TITLE_TYPE = 14;
const TITLE_LINE = 16.8;

// The card: 1 px border, 16 px padding and 16 px between its blocks.
const CARD_BORDER = 1;
const CARD_PADDING = 16;
const CARD_GAP = 16;

// The head holds the title beside the download, pin and kebab buttons (20, 16
// and 20 px wide, 1 px apart, pulled 8 px into the padding, 12 px apart from
// the title), which set its least height.
const ACTIONS_WIDTH = 50;
const TITLE_GAP = 12;
const HEAD_MIN = 20;

// The caption pulls 6 px toward the table.
const CAPTION_PULL = 6;

// A cell's side padding, the header's top and bottom padding, and a body
// row's top and bottom padding and its 1 px rule. The first body row has 4 px more on top, and the
// last has no rule.
const CELL_PAD_X = 12;
const HEADER_PAD_Y = 10;
const ROW_PAD_Y = 7;
const ROW_RULE = 1;
const FIRST_ROW_EXTRA = 4;

// The sort arrow sits 3 px after its label.
const ARROW_GAP = 3;
const ARROW = '↑';

/** The px "Show all N rows" adds to the card: a 1 px rule, 7 px above its
 *  13 px line, in place of the gap above it. */
export const SHOW_ALL_PX = 1 + 7 + TABLE_LINE;

// A sideways scrollbar under a table wider than its card. Chrome draws it at
// 4 px and Firefox's thin bar is 8 px. The larger is budgeted.
const SCROLLBAR = 8;

// px added to the natural width before it is taken in whole cells, for the
// letter-spacing, subpixel rounding and fallback faces the advances miss.
const WIDTH_SLACK = 4;

const arrowBlock = (): number => ARROW_GAP + textWidth(ARROW, 400, TABLE_TYPE);

/** Whether `unit` fits two lines of a value column's header. */
export const unitFitsHeader = (unit: string): boolean =>
    wrappedLines(unit, HEADER_LABEL_MAX - arrowBlock(), 400, TABLE_TYPE) <= 2;

// A header label's own width, wrapped at HEADER_LABEL_MAX unless one word is
// wider, and its lines.
const headerBox = (label: string): { width: number; lines: number } => {
    const arrow = arrowBlock();
    const whole = textWidth(label, 400, TABLE_TYPE) + arrow;

    if (whole <= HEADER_LABEL_MAX) {
        return { width: whole, lines: 1 };
    }

    const longest = Math.max(
        ...label.split(/\s+/).map((word) => textWidth(word, 400, TABLE_TYPE) + arrow),
    );

    return {
        width: Math.max(HEADER_LABEL_MAX, longest),
        lines: Math.max(1, wrappedLines(label, HEADER_LABEL_MAX - arrow, 400, TABLE_TYPE)),
    };
};

// Whether a column's cells wrap at ROW_LABEL_MAX: the row labels and the
// names.
const wraps = (index: number, namesColumn: number | undefined): boolean =>
    index === 0 || index === namesColumn;

/** A body row's height in px, padding and rule included, in a table
 *  `frameWidth` px wide. `scale` is the root font size over 16 px, which the
 *  row's type and padding follow, and is 1 at the design cell. The labels wrap
 *  at ROW_LABEL_MAX, or 40% of a narrow table. A first-column name hidden as a
 *  repeat (`repeated`) takes no line. */
export const rowPx = (
    row: TableCell[],
    {
        namesColumn,
        frameWidth,
        scale = 1,
        repeated = false,
    }: { namesColumn?: number; frameWidth: number; scale?: number; repeated?: boolean },
): number => {
    const labelMax = Math.min(ROW_LABEL_MAX, (0.4 * frameWidth) / scale);
    const lines = row.map(({ text }, index) =>
        wraps(index, namesColumn) && !(index === 0 && repeated)
            ? wrappedLines(text, labelMax, index === 0 ? 400 : 700, TABLE_TYPE, 'anywhere')
            : 1,
    );

    return (2 * ROW_PAD_Y + Math.max(1, ...lines) * TABLE_LINE) * scale + ROW_RULE;
};

// The table's natural width in px: each column as wide as its widest cell
// (body cells bold but the first, on one line) or its header label. Row labels
// and names stop at ROW_LABEL_MAX.
const measuredWidthPx = (view: TableView): number =>
    view.columns.reduce((sum, label, index) => {
        const widest = Math.max(
            0,
            ...view.rows.map((row) =>
                textWidth(row[index]?.text ?? '', index === 0 ? 400 : 700, TABLE_TYPE),
            ),
        );
        const body = wraps(index, view.namesColumn) ? Math.min(widest, ROW_LABEL_MAX) : widest;

        return sum + Math.max(body, headerBox(label).width) + 2 * CELL_PAD_X;
    }, 0);

// Each display table's natural width, measured once, since a table's height is
// asked for at many widths.
const naturalWidths = new WeakMap<TableView, number>();

const tableWidthPx = (view: TableView): number => {
    let width = naturalWidths.get(view);

    if (width === undefined) {
        width = measuredWidthPx(view);
        naturalWidths.set(view, width);
    }

    return width;
};

/** A card's border and padding on both sides, in px. */
export const CARD_INSET = 2 * (CARD_BORDER + CARD_PADDING);

/** The px a card's head takes: the title wrapped beside the actions,
 *  no wider than `titleMax`, or the actions' own height when that is taller.
 *  `inner` is the card's width inside its border and padding. */
export const headPx = (title: string, inner: number, titleMax = Infinity): number =>
    Math.max(
        HEAD_MIN,
        wrappedLines(
            title,
            Math.min(titleMax, inner - ACTIONS_WIDTH - TITLE_GAP),
            TITLE_WEIGHT,
            TITLE_TYPE,
        ) * TITLE_LINE,
    );

/** What a table card shows: the display table, and whether it runs the
 *  widget's cells transposed (series down the side, periods across). */
export type TableDisplay = { view: TableView; transposed: boolean };

/** The cells a table card is built from. */
export type TableCells = Pick<TableWidget, 'columns' | 'rows' | 'namesColumn'>;

/** `cells` turned on their side: the first column's cells become the header,
 *  the headers after the first become the first column, which holds the
 *  names (`namesColumn: 0`) under a blank header. Run it on the widget's raw
 *  cells, before `tableView`, so the display rules apply to the axis shown. */
export const transposed = ({ columns, rows }: TableCells): TableCells => ({
    columns: ['', ...rows.map((row) => cellText(row[0] ?? '—'))],
    rows: columns.slice(1).map((name, at) => [name, ...rows.map((row) => row[at + 1] ?? '—')]),
    namesColumn: 0,
});

/** The card's natural width in whole cells: the table, the card's padding
 *  and border, and slack, rounded up. The layout clamps it to the card's
 *  span. An empty table is the padding alone. */
export const tableWidthCells = ({ view }: TableDisplay): number =>
    Math.ceil((tableWidthPx(view) + CARD_INSET + WIDTH_SLACK) / CELL_PX);

/** Whether a table shows transposed: its display table has more columns than
 *  rows, it does not fit TABLE_WIDTH_DEFAULT, and turned on its side it does.
 *  `view` is `cells`' display table and `unit` the unit it was built with.
 *  `tableDisplay` asks only of a series table, whose columns after the first
 *  hold values. */
export const shouldTranspose = (
    cells: TableCells,
    view: TableView,
    unit?: TableUnit | null,
): boolean => {
    if (view.columns.length <= view.rows.length) {
        return false;
    }

    if (tableWidthCells({ view, transposed: false }) <= TABLE_WIDTH_DEFAULT) {
        return false;
    }

    const turned = transposed(cells);
    const turnedView = tableView(turned.columns, turned.rows, turned.namesColumn, { unit });

    return tableWidthCells({ view: turnedView, transposed: true }) <= TABLE_WIDTH_DEFAULT;
};

const dataText = (cell: CardData['rows'][number][number]): string =>
    cell == null ? '' : String(cell);

/** The one unit every row of the widget is in, or null. `info.unit` names
 *  it, unless the data's unit column holds more than one value, when the
 *  table shows a Unit column instead. */
export const tableUnit = ({ info, data }: Pick<TableWidget, 'info' | 'data'>): string | null => {
    const unit = info?.unit?.trim();

    if (!unit) {
        return null;
    }

    const at = data ? data.columns.findIndex(({ key }) => key === 'unit') : -1;
    const varies = at >= 0 && new Set(data?.rows.map((row) => dataText(row[at]))).size > 1;

    return varies ? null : shownUnit(unit);
};

// The widget's rows with each cell of the Unit column, which a payload table
// has when its rows mix units, in words beside its row's value.
const wordedRows = ({
    columns,
    rows,
    series,
    data,
}: Pick<TableWidget, 'columns' | 'rows' | 'series' | 'data'>): (string | Figure)[][] => {
    const label = data?.columns.find(({ key }) => key === 'unit')?.label;
    const at = series || label === undefined ? -1 : columns.lastIndexOf(label);

    return at < 0
        ? rows
        : rows.map((row) =>
              row.with(
                  at,
                  shownUnit(cellText(row[at] ?? ''), cellValue(row.at(-1) ?? '') ?? undefined) ??
                      '',
              ),
          );
};

// Whether the table's last column is its data's value column, the one
// column a unit can head. A payload table copies its labels from its data.
// A series table names series in its headers, and so does one saved before
// `series` was set, so the label test holds for it as well.
const valueColumnLast = ({
    columns,
    series,
    data,
}: Pick<TableWidget, 'columns' | 'series' | 'data'>): boolean => {
    const label = data?.columns.find(({ key }) => key === 'value')?.label;

    return !series && label !== undefined && label === columns.at(-1);
};

type DisplayWidget = Pick<
    TableWidget,
    'columns' | 'rows' | 'namesColumn' | 'series' | 'info' | 'data'
>;

/**
 * What a table card shows, built the same way for the card and for the span
 * a fresh card spawns at.
 *
 * - The unit (`tableUnit`) heads the value column when the last column is
 *   the data's value column (`valueColumnLast`) and the unit fits two lines
 *   of the header (`unitFitsHeader`). Otherwise it leads the caption, as it
 *   does on a series table, whose headers name series.
 * - A series table is transposed when `shouldTranspose` says so: the raw
 *   cells are turned before `tableView`, so the names are shortened and the
 *   decimals aligned along the axis shown.
 */
export const tableDisplay = (widget: DisplayWidget): TableDisplay => {
    const text = tableUnit(widget);
    const unit: TableUnit | null = text
        ? { text, place: valueColumnLast(widget) && unitFitsHeader(text) ? 'header' : 'caption' }
        : null;
    const view = tableView(widget.columns, wordedRows(widget), widget.namesColumn, { unit });

    if (widget.series && shouldTranspose(widget, view, unit)) {
        const turned = transposed(widget);

        return {
            view: tableView(turned.columns, turned.rows, turned.namesColumn, { unit }),
            transposed: true,
        };
    }

    return { view, transposed: false };
};

/** The body rows a table of `total` rows shows: `shown` when it is set,
 *  held between TABLE_ROWS_FLOOR (or every row of a shorter table) and every
 *  row, else TABLE_ROWS_COLLAPSED at most. */
export const rowsShown = (total: number, shown?: number): number => {
    if (shown === undefined || !Number.isFinite(shown)) {
        return Math.min(TABLE_ROWS_COLLAPSED, total);
    }

    return Math.min(total, Math.max(Math.min(TABLE_ROWS_FLOOR, total), Math.round(shown)));
};

/** The control under a table, and the count a press shows. */
export type ShowControl = { label: 'all' | 'fewer'; to: number } | null;

/**
 * The control under a table showing `shown` of its `total` rows. While rows
 * are left out it is "Show all", which shows every row. With every row shown
 * it is "Show fewer", back to `fewer` (the count "Show all" was pressed at)
 * or else the default count, and there is none when that count is every row.
 * A table with no more rows than TABLE_ROWS_FLOOR has none.
 */
export const showControl = (total: number, shown: number, fewer?: number | null): ShowControl => {
    if (total <= TABLE_ROWS_FLOOR) {
        return null;
    }

    if (shown < total) {
        return { label: 'all', to: total };
    }

    const back = rowsShown(total, fewer ?? undefined);

    return back < total ? { label: 'fewer', to: back } : null;
};

/** A table's heights in cells by body rows shown, from `floor` to `total`
 *  rows. `heightAt(n)` is the card's height with `n` rows, and `pad` the
 *  rows of space the card may carry under every row. */
export type ShownBand = {
    floor: number;
    total: number;
    heightAt: (shown: number) => number;
    pad: number;
};

/** The most body rows whose card fits `height` cells, and the floor when
 *  none does. */
export const shownFor = (height: number, { floor, total, heightAt }: ShownBand): number => {
    let best = floor;

    for (let shown = floor + 1; shown <= total; shown += 1) {
        if (heightAt(shown) <= height) {
            best = shown;
        }
    }

    return best;
};

/** What a table card reports and shows: its height in cells, the body rows
 *  it shows, the spare cells under the last row, and its band. */
export type ShownFit = {
    rows: number;
    shown: number;
    spare: number;
    flex: { min: number; max: number; ideal: number; tidyMin: number };
};

/**
 * What a table card reports with `shown` body rows, and the rows it shows.
 * The card's height is the height its rows need plus `spare` whole cells.
 *
 * - The band runs from the height at the floor to the height with every row
 *   and its pad. `tidyMin` is the height of the rows shown, so Tidy never
 *   hides a row.
 * - An `ask` within the band takes the most rows that fit it, and the card
 *   takes the height asked. The spare is the ask less the height those rows
 *   need.
 * - A `held` height, the one the card loaded with, sets the spare when it is
 *   the need plus 0 to `pad` cells, and sets it to 0 otherwise.
 * - Otherwise the card takes the need plus the `spare` it carries, so a
 *   change in the need moves the card by that change.
 */
export const shownFit = (
    band: ShownBand,
    shown: number,
    { ask, held, spare = 0 }: { ask?: number; held?: number; spare?: number } = {},
): ShownFit => {
    const { total, heightAt, pad } = band;
    const own = heightAt(shown);
    const min = heightAt(band.floor);
    const max = heightAt(total) + pad;
    const flex = (rows: number) => ({
        min,
        max,
        ideal: heightAt(rows),
        tidyMin: heightAt(rows),
    });

    if (ask !== undefined) {
        const rows = Math.min(Math.max(Math.round(ask), min), max);
        const picked = shownFor(rows, band);

        return { rows, shown: picked, spare: rows - heightAt(picked), flex: flex(picked) };
    }

    const kept =
        held === undefined ? Math.max(0, spare) : held >= own && held <= own + pad ? held - own : 0;

    return { rows: own + kept, shown, spare: kept, flex: flex(shown) };
};

/**
 * The card's height in whole cells at `widthCells` wide, before anything is
 * measured: the head with its wrapped title, the caption, the header (its
 * tallest wrapped label), the body rows shown (`rowsShown` of `shown`, each
 * as tall as its wrapped row label), the
 * control under the table (`showControl`), a sideways scrollbar when the
 * table is wider than the card, the foot, and the card's gaps, padding and
 * border, rounded up. The layout clamps it. `display` defaults
 * to `tableDisplay(widget)`; pass it when the caller has built it.
 */
export const tableRows = ({
    widget,
    widthCells,
    shown,
    display = tableDisplay(widget),
}: {
    widget: DisplayWidget & Pick<TableWidget, 'title' | 'source'>;
    widthCells: number;
    shown?: number;
    display?: TableDisplay;
}): number => {
    const { view } = display;
    const inner = widthCells * CELL_PX - CARD_INSET;
    const head = headPx(widget.title, inner);

    const captionLines = view.caption
        ? (view.caption.lead ? wrappedLines(view.caption.lead, inner, 700, TABLE_TYPE) : 0) +
          wrappedLines(view.caption.details.join(' · '), inner, 400, TABLE_TYPE)
        : 0;
    const caption = captionLines ? captionLines * CAPTION_LINE + CARD_GAP - CAPTION_PULL : 0;

    const headerLines = Math.max(1, ...view.columns.map((label) => headerBox(label).lines));
    const count = rowsShown(view.rows.length, shown);
    const shownRows = view.rows.slice(0, count);
    const repeated = repeatedNames(
        view,
        shownRows.map((_, at) => at),
    );
    const body = count
        ? shownRows.reduce(
              (sum, row, at) =>
                  sum +
                  rowPx(row, {
                      namesColumn: view.namesColumn,
                      frameWidth: inner,
                      repeated: repeated[at],
                  }),
              FIRST_ROW_EXTRA - ROW_RULE,
          )
        : 0;
    const table =
        2 * HEADER_PAD_Y +
        headerLines * TABLE_LINE +
        body +
        (tableWidthPx(view) > inner ? SCROLLBAR : 0);
    const showAll = showControl(view.rows.length, count) ? SHOW_ALL_PX : 0;

    const px =
        CARD_INSET +
        head +
        CARD_GAP +
        caption +
        table +
        showAll +
        CARD_GAP +
        footPx(widget.info, inner);

    return Math.ceil(px / CELL_PX);
};
