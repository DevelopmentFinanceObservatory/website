/**
 * The table card's display table and its size before anything is measured. `tableDisplay` is the
 * one source of what the card shows, so the width a fresh card spawns at is the width of the text
 * it renders. The estimates err wide and tall: a cell too many shows a little white space and a
 * cell too few a scrollbar.
 *
 * Every px figure is at the 20 px design cell (a 16 px root), so the cell counts are right at every
 * window width. The figures mirror `TableCard.module.scss`, `Card.module.scss` and
 * `CardChrome.module.scss` (the foot, in `footFit.ts`). A change to one changes the other.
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

export const CELL_PX = 20;

/** The width in cells a table spawns at, and that a table too wide for it is transposed to fit.
 *  Layout's `SPAN_DEFAULT.table.w` takes this value. */
export const TABLE_WIDTH_DEFAULT = 22;

/** Body rows a table shows until a reader picks another count. */
export const TABLE_ROWS_COLLAPSED = 10;

/** The fewest body rows a table's grip shows. A table with no more rows than this has one
 *  height. */
export const TABLE_ROWS_FLOOR = 3;

export const HEADER_LABEL_MAX = 84;

/** 56% of the narrowest table card's table (286 px inside the card), so the value columns keep the
 *  rest. */
export const ROW_LABEL_MAX = 160;

// Type: 10 px Outfit in the table at line height 1.3, and the caption at 1.35. The title is weight
// 500 at 14 px, line height 1.2.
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

// The title is beside the download, pin and kebab buttons (20, 16 and 20 px wide, 1 px apart,
// pulled 8 px into the padding), which set the head's least height.
const ACTIONS_WIDTH = 50;
const TITLE_GAP = 12;
const HEAD_MIN = 20;

const CAPTION_PULL = 6;

// A body row's vertical padding excludes its 1 px rule. The first body row has 4 px more on top,
// and the last has no rule.
const CELL_PAD_X = 12;
const HEADER_PAD_Y = 10;
const ROW_PAD_Y = 7;
const ROW_RULE = 1;
const FIRST_ROW_EXTRA = 4;

const ARROW_GAP = 3;
const ARROW = '↑';

/** A 1 px rule, 7 px above its 13 px line, in place of the gap above it. */
export const SHOW_ALL_PX = 1 + 7 + TABLE_LINE;

// Chrome draws a sideways scrollbar at 4 px and Firefox's thin bar is 8 px. The larger is budgeted.
const SCROLLBAR = 8;

// px for the letter-spacing, subpixel rounding and fallback faces the advances miss.
const WIDTH_SLACK = 4;

const arrowBlock = (): number => ARROW_GAP + textWidth(ARROW, 400, TABLE_TYPE);

export const unitFitsHeader = (unit: string): boolean =>
    wrappedLines(unit, HEADER_LABEL_MAX - arrowBlock(), 400, TABLE_TYPE) <= 2;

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

const wraps = (index: number, namesColumn: number | undefined): boolean =>
    index === 0 || index === namesColumn;

/** `scale` is the root font size over 16 px, which the row's type and padding follow. The labels
 *  wrap at ROW_LABEL_MAX, or 40% of a narrow table. A first-column name hidden as a repeat
 *  (`repeated`) takes no line. */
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

const naturalWidths = new WeakMap<TableView, number>();

const tableWidthPx = (view: TableView): number => {
    let width = naturalWidths.get(view);

    if (width === undefined) {
        width = measuredWidthPx(view);
        naturalWidths.set(view, width);
    }

    return width;
};

export const CARD_INSET = 2 * (CARD_BORDER + CARD_PADDING);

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

export type TableDisplay = { view: TableView; transposed: boolean };

export type TableCells = Pick<TableWidget, 'columns' | 'rows' | 'namesColumn'>;

/** `cells` turned on their side, series down the side. Run it on the widget's raw cells, before
 *  `tableView`, so the display rules apply to the axis shown. */
export const transposed = ({ columns, rows }: TableCells): TableCells => ({
    columns: ['', ...rows.map((row) => cellText(row[0] ?? '—'))],
    rows: columns.slice(1).map((name, at) => [name, ...rows.map((row) => row[at + 1] ?? '—')]),
    namesColumn: 0,
});

export const tableWidthCells = ({ view }: TableDisplay): number =>
    Math.ceil((tableWidthPx(view) + CARD_INSET + WIDTH_SLACK) / CELL_PX);

/** Ask only of a series table, whose columns after the first are values. */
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

/** Null when the data's unit column has more than one value, when the table shows a Unit column
 *  instead. */
export const tableUnit = ({ info, data }: Pick<TableWidget, 'info' | 'data'>): string | null => {
    const unit = info?.unit?.trim();

    if (!unit) {
        return null;
    }

    const at = data ? data.columns.findIndex(({ key }) => key === 'unit') : -1;
    const varies = at >= 0 && new Set(data?.rows.map((row) => dataText(row[at]))).size > 1;

    return varies ? null : shownUnit(unit);
};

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

// A unit can head only the data's value column. A payload table copies its labels from its data. A
// series table names series in its headers, and so does one saved before `series` was set, so the
// label test works for it as well.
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
 * The unit heads the value column when that is the last column and the unit fits two lines.
 * Otherwise it leads the caption.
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

export const rowsShown = (total: number, shown?: number): number => {
    if (shown === undefined || !Number.isFinite(shown)) {
        return Math.min(TABLE_ROWS_COLLAPSED, total);
    }

    return Math.min(total, Math.max(Math.min(TABLE_ROWS_FLOOR, total), Math.round(shown)));
};

export type ShowControl = { label: 'all' | 'fewer'; to: number } | null;

/** `fewer` is the count "Show all" was pressed at, which "Show fewer" goes back to. */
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

export type ShownBand = {
    floor: number;
    total: number;
    heightAt: (shown: number) => number;
    pad: number;
};

export const shownFor = (height: number, { floor, total, heightAt }: ShownBand): number => {
    let best = floor;

    for (let shown = floor + 1; shown <= total; shown += 1) {
        if (heightAt(shown) <= height) {
            best = shown;
        }
    }

    return best;
};

export type ShownFit = {
    rows: number;
    shown: number;
    spare: number;
    flex: { min: number; max: number; ideal: number; tidyMin: number };
};

/**
 * What a table card reports with `shown` body rows. The card's height is the height its rows need
 * plus `spare` whole cells.
 *
 * - `tidyMin` is the height of the rows shown, so Tidy never hides a row.
 * - An `ask` within the band takes the most rows that fit it, and the card takes the height asked.
 * - A `held` height, the one the card loaded with, sets the spare when it is the need plus 0 to
 *   `pad` cells, and sets it to 0 otherwise.
 * - Otherwise the spare stays, so a change in the need moves the card by that change.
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

/** Before anything is measured. Pass `display` when the caller has built it. */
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
