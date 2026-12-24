import classNames from 'classnames';

import cardStyles from './Card.module.scss';
import styles from './LivePlaceholder.module.scss';

/**
 * A card with nothing to draw, as a card of a shared page whose data was
 * withdrawn is. It fills the box it is given and measures nothing, so the board
 * holds the size its author gave it.
 */
const UnavailableCard = ({ title, message }: { title: string; message: string }) => (
    <article className={classNames(cardStyles.card, styles.failed)}>
        {title && <p className={cardStyles.cardTitle}>{title}</p>}
        <div className={styles.failure}>
            <p className={styles.failureText}>{message}</p>
        </div>
    </article>
);

export default UnavailableCard;
