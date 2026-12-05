import styles from './Roadmap.module.scss';

import PageHero from '@/components/molecules/PageHero/PageHero';

/**
 * The Roadmap page while the docs corpus version the site serves has no
 * roadmap (src/lib/roadmap/served.ts): the hero without its tabs, and a line
 * saying so.
 */
const RoadmapUnavailable = () => (
    <section className={styles.section}>
        <PageHero tone="dark" boxMinHeight={225}>
            <h1 className={styles.title}>Roadmap</h1>
            <p className={styles.lead}>
                What is available in the graph and what is currently on the horizon
            </p>
        </PageHero>
        <div className={styles.body}>
            <p className={styles.empty}>The roadmap is unavailable right now. Try again later.</p>
        </div>
    </section>
);

export default RoadmapUnavailable;
