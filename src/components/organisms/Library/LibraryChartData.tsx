import styles from './LibraryArtifact.module.scss';
import { LibraryCardDownload } from './LibraryCardDownload';

import JsonLd from '@/components/atoms/JsonLd/JsonLd';
import {
    ChartRowsTable,
    shownRowsNote,
} from '@/components/molecules/ChartRowsTable/ChartRowsTable';
import type { LibraryChartData as ChartData } from '@/lib/library/chartData';
import { formatWindow } from '@/lib/studio/period';

// A card with no rows shows its lead and source line alone: no table, no
// download and no window in its summary.
export const LibraryChartData = ({ data }: { data: ChartData }): React.JSX.Element => {
    // A table cut to fit the page says so above it, beside the download of
    // the full data, since a cut table can run to thousands of pixels.
    const cut = data.rows.length < data.totalRows;
    const note = cut ? shownRowsNote(data) : data.fileNote;
    const download =
        data.download && data.csvHref ? (
            <LibraryCardDownload
                href={data.csvHref}
                kind={data.download.kind}
                cardRef={data.download.ref}
                shared={data.download.shared}
                label={data.label}
            />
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
