import styles from './ChartRowsTable.module.scss';

import { type ChartTable, type Row, type TableColumn, tableColumnsOf } from '@/lib/share/cardFacts';
import { formatPeriod, formatWindow } from '@/lib/studio/period';

const count = (n: number): string => n.toLocaleString('en-GB');

// Grouped as en-GB writes it, every stored digit kept: the default cap of
// three fraction digits would round a value the CSV holds whole.
const formatValue = (value: number): string =>
    value.toLocaleString('en-GB', { maximumFractionDigits: 20 });

const cellOf = (row: Row, column: TableColumn): string =>
    column === 'period' ? formatPeriod(row.period) : (row[column] ?? '');

/** "Showing 250 of 2,000 rows, 2016–2023.", and "Showing none of 2,000
 *  rows." for a table the page has no rows left for. */
export const shownRowsNote = ({
    rows,
    totalRows,
    shownWindow,
}: Pick<ChartTable, 'rows' | 'totalRows' | 'shownWindow'>): string =>
    shownWindow
        ? `Showing ${count(rows.length)} of ${count(totalRows)} rows, ${formatWindow(shownWindow)}.`
        : `Showing none of ${count(totalRows)} rows.`;

/** The rows a chart's table shows, one per series and period, as server
 *  HTML, under `caption` and the values every row shares
 *  (`tableColumnsOf`). Every row is in the HTML; the frame scrolls past a
 *  set height under a header that stays put. */
export const ChartRowsTable = ({
    caption,
    table,
}: {
    caption: string;
    table: Pick<ChartTable, 'rows' | 'seriesHeading' | 'periodHeading'>;
}): React.JSX.Element => {
    const { shown, shared } = tableColumnsOf(table.rows);
    const sharedPeriod = shared.period === undefined ? [] : [formatPeriod(shared.period)];
    // A shared value the caption already names ("Kenya" under "Life
    // expectancy in Kenya") is left out of it.
    const context = [shared.series ?? [], sharedPeriod, shared.unit ?? []]
        .flat()
        .filter((part) => !caption.toLowerCase().includes(part.toLowerCase()));
    const headings: Record<TableColumn, string> = {
        series: table.seriesHeading,
        period: table.periodHeading,
        unit: 'Unit',
    };

    return (
        // The frame scrolls, so it takes focus for a keyboard reader to
        // scroll it.
        <div className={styles.frame} role="region" aria-label={caption} tabIndex={0}>
            <table className={styles.table}>
                <caption>
                    <b>{caption}</b>
                    {context.map((part) => ` · ${part}`).join('')}
                </caption>
                <thead>
                    <tr>
                        {shown.map((column) => (
                            <th key={column} scope="col" className={styles[column]}>
                                {headings[column]}
                            </th>
                        ))}
                        <th scope="col" className={styles.value}>
                            Value
                        </th>
                    </tr>
                </thead>
                <tbody>
                    {table.rows.map((row, index) => (
                        <tr key={index}>
                            {shown.map((column, at) =>
                                at === 0 ? (
                                    <th key={column} scope="row" className={styles[column]}>
                                        {cellOf(row, column)}
                                    </th>
                                ) : (
                                    <td key={column} className={styles[column]}>
                                        {cellOf(row, column)}
                                    </td>
                                ),
                            )}
                            <td className={styles.value}>{formatValue(row.value)}</td>
                        </tr>
                    ))}
                </tbody>
            </table>
        </div>
    );
};
