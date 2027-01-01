/**
 * What a table card shows of its widget's cells, and in what order.
 *
 * A column holding one value in every row says that value once, in a
 * caption above the table ("Recipient: Zimbabwe"), unless every column but
 * the value holds one value, when they all stay. The column of variable
 * names, which the widget marks, drops the parts its names share to the
 * caption too, keeping what tells the rows apart, as the chart legend does.
 * Other columns hold names of places, donors and periods, and stay whole. The unit, when the caller gives one, heads the value column or
 * leads the caption. Each numeric column's plain numbers show one count of
 * decimals. Display only: the download and the widget keep the cells as they
 * came.
 */
import { splitLabels } from './seriesLabels.ts';
import type { Figure } from './statFace.ts';

/** A cell's display text, its full text when the table shortened it, and the
 *  number of a figure. */
export type TableCell = { text: string; full?: string; value?: number };

export type TableCaption = {
    /** The parts every name shares. */
    lead?: string;
    /** The unit when the caption says it, then one "Column: value" per column
     *  dropped for holding one value. */
    details: string[];
};

export type TableView = {
    caption: TableCaption | null;
    columns: string[];
    rows: TableCell[][];
    /** Whether a column sorts by number: the value column (the last), and
     *  any other whose cells are all numbers or blank. */
    numeric: boolean[];
    /** Where the names column sits among `columns`, when it stays. */
    namesColumn?: number;
};

export type TableSort = { column: number; direction: 'ascending' | 'descending' };

const BLANK = '—';

const isBlank = (text: string): boolean => text === '' || text === BLANK;

const LETTER_SIZES: Record<string, number> = { K: 1e3, M: 1e6, B: 1e9, T: 1e12 };

// The numbers of a table saved before its cells were figures: "441.9",
// "-0.25", "37.0 K", "23.4 M".
const CELL_NUMBER = /^(-?\d+(?:\.\d+)?)(?: ([KMBT]))?$/;

/** The text of a table card's cell. */
export const cellText = (cell: string | Figure): string =>
    typeof cell === 'string' ? cell : cell.text;

/** The number of a table card's cell: a figure's own, or the one a saved
 *  text reads as, and null for any other text. */
export const cellValue = (cell: string | Figure): number | null => {
    if (typeof cell !== 'string') {
        return cell.value;
    }

    const match = CELL_NUMBER.exec(cell);

    if (!match) {
        return null;
    }

    return Number(match[1]) * (match[2] ? LETTER_SIZES[match[2]]! : 1);
};

type SplitNames = { names: Map<string, string>; dropped: string[] };

// Each distinct name's short form and what was taken out of them, or null
// when nothing was.
const splitNames = (cells: string[]): SplitNames | null => {
    const distinct = [...new Set(cells)];
    const { names, dropped } = splitLabels(distinct);

    return dropped.length
        ? { names: new Map(distinct.map((name, at) => [name, names[at]!])), dropped }
        : null;
};

/** Where `tableView` says the card's unit: in place of the value column's
 *  header, or as the caption's first detail. */
export type TableUnit = { text: string; place: 'header' | 'caption' };

export type TableViewOptions = { unit?: TableUnit | null };

// A number with no letter, its decimals, and the sign of a percentage.
const PLAIN_NUMBER = /^-?[\d,]+(?:\.(\d+))?(%?)$/;

/** The most decimals a column's plain numbers are padded to. */
export const MAX_DECIMALS = 2;

// The column's cells with every plain number padded to the most decimals any
// of them shows, up to MAX_DECIMALS: "5" beside "4.25" reads "5.00". A number
// with a K, M, B or T keeps its one decimal, and any other text stays.
const alignDecimals = (cells: string[]): string[] => {
    const places = Math.min(
        MAX_DECIMALS,
        Math.max(0, ...cells.map((cell) => PLAIN_NUMBER.exec(cell)?.[1]?.length ?? 0)),
    );

    return cells.map((cell) => {
        const match = PLAIN_NUMBER.exec(cell);
        const shown = match?.[1]?.length ?? 0;

        if (!match || shown >= places) {
            return cell;
        }

        const sign = match[2]!;
        const number = cell.slice(0, cell.length - sign.length);

        return `${number}${shown ? '' : '.'}${'0'.repeat(places - shown)}${sign}`;
    });
};

/** `columns` and `rows` with shared text moved to a caption. `namesColumn`
 *  is the column of variable names, the one whose shared text may go.
 *  `options.unit` puts the card's one unit in the value (last) column's
 *  header or first in the caption's details; the caller decides which. Every
 *  numeric column's plain numbers are padded to the same decimals, at most
 *  two. */
export const tableView = (
    columns: string[],
    rows: (string | Figure)[][],
    namesColumn?: number,
    { unit }: TableViewOptions = {},
): TableView => {
    const last = columns.length - 1;
    const text = (row: (string | Figure)[], index: number) => cellText(row[index] ?? BLANK);
    const column = (index: number) => rows.map((row) => text(row, index));

    // One value in every row, and more than one row to say it in. The value
    // column always stays.
    const single = columns.map(
        (_, index) =>
            index !== last &&
            rows.length > 1 &&
            !isBlank(text(rows[0]!, index)) &&
            new Set(column(index)).size === 1,
    );
    // A table whose rows differ only in value keeps every column.
    const constant = single.every((one, index) => one || index === last)
        ? single.map(() => false)
        : single;
    const numeric = columns.map(
        (_, index) =>
            index === last ||
            rows.every((row) => isBlank(text(row, index)) || cellValue(row[index]!) !== null),
    );
    const kept = columns.flatMap((_, index) => (constant[index] ? [] : [index]));

    // The names column, when it stays and its names share a part.
    const shortened =
        namesColumn !== undefined && kept.includes(namesColumn) && !numeric[namesColumn]
            ? splitNames(column(namesColumn))
            : null;
    const lead = shortened?.dropped.join(' · ');
    const details = [
        ...(unit?.place === 'caption' ? [unit.text] : []),
        ...columns.flatMap((name, index) =>
            constant[index] ? [`${name}: ${text(rows[0]!, index)}`] : [],
        ),
    ];

    const aligned = columns.map((_, index) =>
        numeric[index] ? alignDecimals(column(index)) : null,
    );

    return {
        caption: lead || details.length ? { ...(lead ? { lead } : {}), details } : null,
        columns: kept.map((index) =>
            index === last && unit?.place === 'header' ? unit.text : columns[index]!,
        ),
        rows: rows.map((row, rowIndex) =>
            kept.map((index) => {
                const cell = row[index];
                const full = aligned[index]?.[rowIndex] ?? text(row, index);
                const short = index === namesColumn ? shortened?.names.get(full) : undefined;

                return {
                    ...(short !== undefined && short !== full
                        ? { text: short, full }
                        : { text: full }),
                    ...(typeof cell === 'object' ? { value: cell.value } : {}),
                };
            }),
        ),
        numeric: kept.map((index) => numeric[index]!),
        ...(namesColumn !== undefined && kept.includes(namesColumn)
            ? { namesColumn: kept.indexOf(namesColumn) }
            : {}),
    };
};

/** For each row of `order` (the displayed order, from `sortOrder`), whether
 *  its first cell repeats the one shown above it, so the card may hide it and
 *  name each run once. The first displayed row, a blank cell and a table of
 *  one column (its first column is its values) never repeat. Hidden text is
 *  for the eye only, and the caller keeps it for screen readers. */
export const repeatedNames = (
    view: Pick<TableView, 'rows' | 'columns'>,
    order: number[],
): boolean[] =>
    order.map((rowIndex, at) => {
        const text = view.rows[rowIndex]?.[0]?.text;
        const above = at > 0 ? view.rows[order[at - 1]!]?.[0]?.text : undefined;

        return view.columns.length > 1 && text !== undefined && !isBlank(text) && text === above;
    });

// A cell's sort key: its number in a numeric column, its shown text in another,
// null when blank (blanks sort last whichever way the column runs).
const sortKey = ({ text, value }: TableCell, numeric: boolean): number | string | null => {
    if (numeric) {
        return value ?? cellValue(text);
    }

    return isBlank(text) ? null : text;
};

/** The row indexes of `rows` in `sort` order; rows that tie keep their order. */
export const sortOrder = (
    rows: TableCell[][],
    numeric: boolean[],
    sort: TableSort | null,
): number[] => {
    const order = rows.map((_, index) => index);

    if (!sort || sort.column >= numeric.length) {
        return order;
    }

    const { column, direction } = sort;
    const isNumeric = numeric[column]!;
    const sign = direction === 'ascending' ? 1 : -1;
    const keys = rows.map((row) => sortKey(row[column] ?? { text: BLANK }, isNumeric));

    return order.sort((a, b) => {
        const left = keys[a]!;
        const right = keys[b]!;

        if (left === null || right === null) {
            return left === right ? 0 : left === null ? 1 : -1;
        }

        return (
            sign *
            (typeof left === 'number' && typeof right === 'number'
                ? left - right
                : String(left).localeCompare(String(right), 'en', { numeric: true }))
        );
    });
};
