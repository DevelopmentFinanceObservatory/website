import classNames from 'classnames';

import cardStyles from './Card.module.scss';
import CardHead from './CardHead';
import styles from './LivePlaceholder.module.scss';
import type { CardExtras } from './types';

/**
 * A card with nothing to draw, as a card of a shared page whose data was
 * withdrawn is. It fills the box it is given and measures nothing, so the board
 * holds the size its author gave it. `extras` gives its owner the card's menu,
 * without what needs the data.
 */
const UnavailableCard = ({
    title,
    message,
    extras,
}: {
    title: string;
    message: string;
    extras?: CardExtras;
}) => (
    <article className={classNames(cardStyles.card, styles.failed)}>
        {extras ? (
            <CardHead
                {...extras}
                viewChoices={[]}
                unitOffer={null}
                onDownload={null}
                onDownloadImage={null}
                onShare={null}
                onInfo={null}
            />
        ) : (
            title && <p className={cardStyles.cardTitle}>{title}</p>
        )}
        <div className={styles.failure}>
            <p className={styles.failureText}>{message}</p>
        </div>
    </article>
);

export default UnavailableCard;
