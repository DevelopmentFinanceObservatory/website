import classNames from 'classnames';

import styles from './SaveNotice.module.scss';

const NOTICES = {
    deleted: 'This conversation was deleted, so new changes here are not saved.',
    behind: 'This conversation changed in another tab. That version replaces this one as soon as no answer is under way here.',
    opened: 'This conversation changed in another tab, and that version is open here.',
};

export type SaveNoticeKind = keyof typeof NOTICES;

/** Shown once a save met a conversation that was deleted, or continued, in
 *  another tab or on another device. */
const SaveNotice = ({ kind, className }: { kind: SaveNoticeKind; className?: string }) => (
    <span className={classNames(styles.notice, className)} role="alert">
        {NOTICES[kind]}
    </span>
);

export default SaveNotice;
