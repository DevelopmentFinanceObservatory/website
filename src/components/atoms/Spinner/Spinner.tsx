import classNames from 'classnames';

import styles from './Spinner.module.scss';

/** `size` is in px, 20 by default. */
type SpinnerProps = {
    size?: number;
    className?: string;
    label?: string;
};

const Spinner = ({ size = 20, className, label = 'Loading' }: SpinnerProps) => (
    <span
        className={classNames(styles.spinner, className)}
        style={{ width: size, height: size }}
        role="status"
        aria-label={label}
    />
);

export default Spinner;
