import type { ReactNode } from 'react';

import { usePanelNav } from '../panelNav';
import { Chevron } from './Glyphs';
import styles from './parts.module.scss';

import type { PanelPage } from '@/lib/studio/promptShell';

type PageShellProps = {
    kind: PanelPage['kind'];
    title: ReactNode;
    meta?: ReactNode;
    children?: ReactNode;
};

export const PageShell = ({ kind, title, meta, children }: PageShellProps) => {
    const { back, backLabel, backToSource } = usePanelNav();

    return (
        <div className={styles.page} data-sp-page={kind}>
            <div className={styles.backRow} data-sp-backrow>
                <button
                    type="button"
                    className={styles.back}
                    title={backLabel}
                    data-sp-back
                    data-sp-key="back"
                    onClick={back}
                >
                    <Chevron direction="left" />
                    <span className={backToSource ? undefined : styles.backLabel}>{backLabel}</span>
                </button>
            </div>
            <h2 className={styles.title}>{title}</h2>
            {typeof meta === 'string' ? meta && <p className={styles.meta}>{meta}</p> : meta}
            {children}
        </div>
    );
};

export const PageText = ({
    children,
    strong = false,
    id,
}: {
    children: ReactNode;
    strong?: boolean;
    id?: string;
}) => (
    <p id={id} className={strong ? `${styles.text} ${styles.strong}` : styles.text}>
        {children}
    </p>
);
