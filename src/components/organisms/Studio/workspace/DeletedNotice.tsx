import classNames from 'classnames';

import styles from './DeletedNotice.module.scss';

/** Shown above the prompt once a save was refused because the conversation
 *  was deleted in another tab or on another device. */
const DeletedNotice = ({ className }: { className?: string }) => (
    <p className={classNames(styles.notice, className)} role="alert">
        This conversation was deleted, so new changes here are not saved.
    </p>
);

export default DeletedNotice;
