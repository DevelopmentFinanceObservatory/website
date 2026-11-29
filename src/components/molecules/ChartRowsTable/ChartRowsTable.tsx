import styles from './ChartRowsTable.module.scss';

import type { ChartTable } from '@/lib/share/cardFacts';
import { formatPeriod, formatWindow } from '@/lib/studio/period';

const count = (n: number): string => n.toLocaleString('en-GB');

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
 *  HTML, under `caption`. */
export const ChartRowsTable = ({
    caption,
    table,
}: {
    caption: string;
    table: Pick<ChartTable, 'rows' | 'seriesHeading' | 'periodHeading'>;
}): React.JSX.Element => (
    <table className={styles.table}>
        <caption>{caption}</caption>
        <thead>
            <tr>
                <th scope="col">{table.seriesHeading}</th>
                <th scope="col">{table.periodHeading}</th>
                <th scope="col">Value</th>
                <th scope="col">Unit</th>
            </tr>
        </thead>
        <tbody>
            {table.rows.map(({ series, period, value, unit }, index) => (
                <tr key={index}>
                    <th scope="row">{series}</th>
                    <td>{formatPeriod(period)}</td>
                    <td>{value}</td>
                    <td>{unit}</td>
                </tr>
            ))}
        </tbody>
    </table>
);
