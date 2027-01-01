import type { ReactNode } from 'react';

import styles from './Policy.module.scss';

import PageFade from '@/components/molecules/PageFade/PageFade';
import PageHero from '@/components/molecules/PageHero/PageHero';

const Policy = ({
    title,
    lead,
    children,
}: {
    title: string;
    lead?: string;
    children: ReactNode;
}) => (
    <section className={styles.section}>
        <PageHero tone="light" boxMinHeight={140}>
            <h1 className={styles.title}>{title}</h1>
        </PageHero>

        <div className={styles.body}>
            {lead && <p className={styles.lead}>{lead}</p>}
            <div className={styles.prose}>{children}</div>
        </div>

        <PageFade />
    </section>
);

export default Policy;
