import styles from './ShareData.module.scss';

import {
    ChartRowsTable,
    shownRowsNote,
} from '@/components/molecules/ChartRowsTable/ChartRowsTable';
import type { ShareRecord } from '@/lib/chat/apisShares';
import type { ShareChartData } from '@/lib/studio/shareData';

// A card with no rows shows its lead and source line alone, and a stored
// card, which has no slot, shows its table with no CSV link.
const ShareCardData = ({ data }: { data: ShareChartData }): React.JSX.Element => {
    // A table cut to fit the page says so above it, beside the link to the
    // full data, as the Library's does.
    const cut = data.rows.length < data.totalRows;
    const note = cut ? shownRowsNote(data) : data.fileNote;
    const download = data.csvHref ? (
        <a href={data.csvHref} aria-label={`Download CSV of ${data.title}`}>
            Download CSV
        </a>
    ) : null;

    return (
        <details className={styles.card}>
            <summary>{data.title}</summary>
            {data.lead ? <p>{data.lead}</p> : null}
            {data.sourceLine ? <p>{data.sourceLine}</p> : null}
            {note ? (
                <p>
                    {note} {download}
                </p>
            ) : download ? (
                <p>{download}</p>
            ) : null}
            {data.rows.length ? <ChartRowsTable caption={data.caption} table={data} /> : null}
        </details>
    );
};

/**
 * The data behind a share's cards, below the Studio canvas: one disclosure
 * per data card, in page order, with the card's lead sentence, sources, CSV
 * link and table where it has each, as server HTML. The heading names the
 * share's kind: "this card" for a card share, "these cards" for a canvas or
 * conversation. Nothing renders when no card has data.
 */
export const ShareData = ({
    kind,
    cards,
}: {
    kind: ShareRecord['kind'];
    cards: readonly ShareChartData[];
}) =>
    cards.length ? (
        <section className={styles.section} aria-labelledby="share-data-heading">
            <h2 id="share-data-heading" className={styles.heading}>
                Data in {kind === 'card' ? 'this card' : 'these cards'}
            </h2>
            {cards.map((data) => (
                <ShareCardData key={data.id} data={data} />
            ))}
        </section>
    ) : null;
