/**
 * What a table card shows of its widget's cells, and in what order. Display only: the download and
 * the widget keep the cells as they came.
 *
 * A column with one value in every row moves that value to a caption ("Recipient: Zimbabwe"),
 * unless every column but the value has one value, when they all stay. The column of variable names
 * moves the parts its names share to the caption too. Other columns name places, donors and
 * periods, and stay whole.
 */
import { splitLabels } from './seriesLabels.ts';
import type { Figure } from './statFace.ts';

export type TableCell = { text: string; full?: string; value?: number };

export type TableCaption = {
    lead?: string;
    /** The unit when the caption says it, then one "Column: value" per column moved out. */
    details: string[];
};

export type TableView = {
    caption: TableCaption | null;
    columns: string[];
    rows: TableCell[][];
    /** The value column (the last), and any other whose cells are all numbers or blank. */
    numeric: boolean[];
    namesColumn?: number;
};

export type TableSort = { column: number; direction: 'ascending' | 'descending' };

const BLANK = '—';

const isBlank = (text: string): boolean => text === '' || text === BLANK;

const LETTER_SIZES: Record<string, number> = { K: 1e3, M: 1e6, B: 1e9, T: 1e12 };

// The numbers of a table saved before its cells were figures: "441.9", "-0.25", "37.0 K", "23.4 M".
const CELL_NUMBER = /^(-?\d+(?:\.\d+)?)(?: ([KMBT]))?$/;

export const cellText = (cell: string | Figure): string =>
    typeof cell === 'string' ? cell : cell.text;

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

const splitNames = (cells: string[]): SplitNames | null => {
    const distinct = [...new Set(cells)];
    const { names, dropped } = splitLabels(distinct);

    return dropped.length
        ? { names: new Map(distinct.map((name, at) => [name, names[at]!])), dropped }
        : null;
};

export type TableUnit = { text: string; place: 'header' | 'caption' };

export type TableViewOptions = { unit?: TableUnit | null };

const PLAIN_NUMBER = /^-?[\d,]+(?:\.(\d+))?(%?)$/;

export const MAX_DECIMALS = 2;

// "5" beside "4.25" reads "5.00". A number with a K, M, B or T keeps its one decimal, and any other
// text stays.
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

/** `namesColumn` is the column of variable names, the one whose shared text may go. The caller
 *  decides where the unit goes. */
export const tableView = (
    columns: string[],
    rows: (string | Figure)[][],
    namesColumn?: number,
    { unit }: TableViewOptions = {},
): TableView => {
    const last = columns.length - 1;
    const text = (row: (string | Figure)[], index: number) => cellText(row[index] ?? BLANK);
    const column = (index: number) => rows.map((row) => text(row, index));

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

/** A table of one column never repeats, since its first column is its values. Hidden text is for
 *  the eye only, and the caller keeps it for screen readers. */
export const repeatedNames = (
    view: Pick<TableView, 'rows' | 'columns'>,
    order: number[],
): boolean[] =>
    order.map((rowIndex, at) => {
        const text = view.rows[rowIndex]?.[0]?.text;
        const above = at > 0 ? view.rows[order[at - 1]!]?.[0]?.text : undefined;

        return view.columns.length > 1 && text !== undefined && !isBlank(text) && text === above;
    });

const sortKey = ({ text, value }: TableCell, numeric: boolean): number | string | null => {
    if (numeric) {
        return value ?? cellValue(text);
    }

    return isBlank(text) ? null : text;
};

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
