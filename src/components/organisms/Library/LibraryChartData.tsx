import styles from './LibraryArtifact.module.scss';
import { LibraryCardDownload } from './LibraryCardDownload';

import JsonLd from '@/components/atoms/JsonLd/JsonLd';
import {
    ChartRowsTable,
    shownRowsNote,
} from '@/components/molecules/ChartRowsTable/ChartRowsTable';
import type { LibraryChartData as ChartData } from '@/lib/library/chartData';
import { formatWindow } from '@/lib/studio/period';

/** The name a card's data download gives the card: its label beside a
 *  canvas's tables, else what its values measure. */
export const downloadName = (data: ChartData): string => data.label ?? data.measure;

// A card with no rows shows its lead and source line alone: no table, no
// download and no window in its summary. With `downloadInRow`, the card's
// download sits in the action row under the artifact (ArtifactEmbed), and
// the section offers none of its own.
export const LibraryChartData = ({
    data,
    downloadInRow = false,
}: {
    data: ChartData;
    downloadInRow?: boolean;
}): React.JSX.Element => {
    const { download, csvHref } = data;
    const downloadable = download !== null && csvHref !== null;
    // A table cut to fit the page says so above it, and that the download
    // holds every row, since a cut table can run to thousands of pixels.
    const note =
        data.rows.length < data.totalRows
            ? `${shownRowsNote(data)}${downloadable ? ' The download has every row.' : ''}`
            : data.fileNote;
    const name = data.label ? `Data for ${data.label}` : 'Data';

    return (
        <>
            {data.dataset ? <JsonLd data={data.dataset} /> : null}
            <details className={styles.chartData}>
                <summary>{data.window ? `${name} (${formatWindow(data.window)})` : name}</summary>
                {data.lead ? <p>{data.lead}</p> : null}
                {data.sourceLine ? <p>{data.sourceLine}</p> : null}
                {note ? <p>{note}</p> : null}
                {!downloadInRow && download && csvHref ? (
                    <div className={styles.dataDownload}>
                        <LibraryCardDownload
                            download={download}
                            href={csvHref}
                            name={downloadName(data)}
                            bordered
                        />
                    </div>
                ) : null}
                {data.rows.length ? <ChartRowsTable caption={data.measure} table={data} /> : null}
            </details>
        </>
    );
};
