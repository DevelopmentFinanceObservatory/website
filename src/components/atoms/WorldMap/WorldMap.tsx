import classNames from 'classnames';

import styles from './WorldMap.module.scss';

/**
 * A CSS mask, so the browser fetches the 68 KB drawing once. Inlined, it would sit in every page
 * and again in the RSC payload. src/assets/masks/ is skipped by the svgr rule in next.config.ts.
 */
const WorldMap = ({ className }: { className?: string }) => (
    <div className={classNames(styles.map, className)} aria-hidden="true" />
);

export default WorldMap;
