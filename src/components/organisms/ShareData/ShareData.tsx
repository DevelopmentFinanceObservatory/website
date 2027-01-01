import styles from './ShareData.module.scss';

import { CardData } from '@/components/organisms/CardData/CardData';
import type { ShareRecord } from '@/lib/chat/apisShares';
import type { ShareChartData } from '@/lib/studio/shareData';

/** The data behind a share's cards: one disclosure per data card, in page order, as server HTML.
 *  Nothing renders when no card has data. */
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
                <CardData
                    key={data.id}
                    data={data}
                    heading={data.title}
                    downloadName={data.title}
                    source="share"
                />
            ))}
        </section>
    ) : null;
