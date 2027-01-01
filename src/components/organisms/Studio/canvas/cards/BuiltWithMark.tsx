import styles from './BuiltWithMark.module.scss';

import Logo from '@/assets/svg/logo.svg';

const BuiltWithMark = () => (
    <span className={styles.builtWith}>
        Built with
        <Logo />
    </span>
);

export default BuiltWithMark;
