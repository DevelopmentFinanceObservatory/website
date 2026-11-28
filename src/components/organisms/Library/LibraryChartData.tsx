import styles from './LibraryArtifact.module.scss';

import JsonLd from '@/components/atoms/JsonLd/JsonLd';
import {
    ChartRowsTable,
    shownRowsNote,
} from '@/components/molecules/ChartRowsTable/ChartRowsTable';
import type { LibraryChartData as ChartData } from '@/lib/library/chartData';
import { formatWindow } from '@/lib/studio/period';

export const LibraryChartData = ({ data }: { data: ChartData }): React.JSX.Element => {
    // A table cut to fit the page says so above it, beside the link to the
    // full data, since a cut table can run to thousands of pixels.
    const cut = data.rows.length < data.totalRows;
    const download = (
        <a
            href={data.csvHref}
            aria-label={data.label ? `Download CSV of ${data.label}` : undefined}
        >
            Download CSV
        </a>
    );

    return (
        <>
            <JsonLd data={data.dataset} />
            <details className={styles.chartData}>
                <summary>
                    {data.label ? `Data for ${data.label}` : 'Data'} ({formatWindow(data.window)})
                </summary>
                {data.lead ? <p>{data.lead}</p> : null}
                {data.sourceLine ? <p>{data.sourceLine}</p> : null}
                {cut ? (
                    <p>
                        {shownRowsNote(data)} {download}
                    </p>
                ) : (
                    download
                )}
                {data.rows.length ? (
                    <ChartRowsTable caption={data.dataset.variableMeasured} table={data} />
                ) : null}
            </details>
        </>
    );
};
