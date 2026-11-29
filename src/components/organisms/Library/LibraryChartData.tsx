import styles from './LibraryArtifact.module.scss';

import JsonLd from '@/components/atoms/JsonLd/JsonLd';
import {
    ChartRowsTable,
    shownRowsNote,
} from '@/components/molecules/ChartRowsTable/ChartRowsTable';
import type { LibraryChartData as ChartData } from '@/lib/library/chartData';
import { formatWindow } from '@/lib/studio/period';

// A card with no rows shows its lead and source line alone: no table, no
// CSV link and no window in its summary.
export const LibraryChartData = ({ data }: { data: ChartData }): React.JSX.Element => {
    // A table cut to fit the page says so above it, beside the link to the
    // full data, since a cut table can run to thousands of pixels.
    const cut = data.rows.length < data.totalRows;
    const note = cut ? shownRowsNote(data) : data.fileNote;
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
                ) : download ? (
                    <p>{download}</p>
                ) : null}
                {data.rows.length ? <ChartRowsTable caption={data.measure} table={data} /> : null}
            </details>
        </>
    );
};
