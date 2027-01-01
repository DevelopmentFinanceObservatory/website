import styles from './CardData.module.scss';

import {
    ChartRowsTable,
    shownRowsNote,
} from '@/components/molecules/ChartRowsTable/ChartRowsTable';
import { CardDataDownload } from '@/components/organisms/CardDataDownload/CardDataDownload';
import type { PageDownloadSource } from '@/lib/events/studioDownload';
import {
    type CardDisclosure,
    cardDataSummary,
    type CardDownload,
} from '@/lib/share/cardDisclosure';

/** One shared card's data as server HTML, in a disclosure. A table cut to the page's row budget
 *  says so in the note. With `downloadInRow`, the page shows the card's download elsewhere, and the
 *  disclosure shows none. */
export const CardData = ({
    data,
    heading,
    downloadName,
    source,
    downloadInRow = false,
}: {
    data: CardDisclosure & { download: CardDownload | null };
    heading: string;
    downloadName: string;
    source: PageDownloadSource;
    downloadInRow?: boolean;
}): React.JSX.Element => {
    const { download, csvHref } = data;
    const downloadable = download !== null && csvHref !== null;
    const note =
        data.rows.length < data.totalRows
            ? `${shownRowsNote(data)}${downloadable ? ' The download has every row.' : ''}`
            : data.fileNote;

    return (
        <details className={styles.card}>
            <summary>{cardDataSummary(heading, data.window)}</summary>
            {data.lead ? <p>{data.lead}</p> : null}
            {data.sourceLine ? <p>{data.sourceLine}</p> : null}
            {note ? <p>{note}</p> : null}
            {!downloadInRow && download && csvHref ? (
                <div className={styles.download}>
                    <CardDataDownload
                        download={download}
                        href={csvHref}
                        name={downloadName}
                        source={source}
                        bordered
                    />
                </div>
            ) : null}
            {data.rows.length ? <ChartRowsTable caption={data.measure} table={data} /> : null}
        </details>
    );
};
