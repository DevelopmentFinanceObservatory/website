import styles from './LibraryArtifact.module.scss';

import JsonLd from '@/components/atoms/JsonLd/JsonLd';
import type { LibraryChartData as ChartData } from '@/lib/library/chartData';
import { formatPeriod, formatWindow } from '@/lib/studio/period';

const count = (n: number): string => n.toLocaleString('en-GB');

// "Showing 250 of 2,000 rows, 2016–2023.", and "Showing none of 2,000 rows."
// for a table the page has no rows left for.
const shownNote = ({ rows, totalRows, shownWindow }: ChartData): string =>
    shownWindow
        ? `Showing ${count(rows.length)} of ${count(totalRows)} rows, ${formatWindow(shownWindow)}.`
        : `Showing none of ${count(totalRows)} rows.`;

// A card with no rows shows its lead and source line alone: no table, no
// CSV link and no window in its summary.
export const LibraryChartData = ({ data }: { data: ChartData }): React.JSX.Element => {
    // A table cut to fit the page says so above it, beside the link to the
    // full data, since a cut table can run to thousands of pixels.
    const cut = data.rows.length < data.totalRows;
    const note = cut ? shownNote(data) : data.fileNote;
    const download = data.csvHref ? (
        <a
            href={data.csvHref}
            aria-label={data.label ? `Download CSV of ${data.label}` : undefined}
        >
            Download CSV
        </a>
    ) : null;
    const name = data.label ? `Data for ${data.label}` : 'Data';

    return (
        <>
            {data.dataset ? <JsonLd data={data.dataset} /> : null}
            <details className={styles.chartData}>
                <summary>{data.window ? `${name} (${formatWindow(data.window)})` : name}</summary>
                {data.lead ? <p>{data.lead}</p> : null}
                {data.sourceLine ? <p>{data.sourceLine}</p> : null}
                {note ? (
                    <p>
                        {note} {download}
                    </p>
                ) : (
                    download
                )}
                {data.rows.length ? (
                    <table>
                        <caption>{data.measure}</caption>
                        <thead>
                            <tr>
                                <th scope="col">{data.seriesHeading}</th>
                                <th scope="col">{data.periodHeading}</th>
                                <th scope="col">Value</th>
                                <th scope="col">Unit</th>
                            </tr>
                        </thead>
                        <tbody>
                            {data.rows.map(({ series, period, value, unit }, index) => (
                                <tr key={index}>
                                    <th scope="row">{series}</th>
                                    <td>{formatPeriod(period)}</td>
                                    <td>{value}</td>
                                    <td>{unit}</td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                ) : null}
            </details>
        </>
    );
};
