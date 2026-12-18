'use client';

import Image from 'next/image';

import styles from './Publications.module.scss';

import Button from '@/components/atoms/Button/Button';
import PageFade from '@/components/molecules/PageFade/PageFade';
import PageHero from '@/components/molecules/PageHero/PageHero';
import { revealIndex, useReveal } from '@/hooks/useReveal';
import type { Publication, PublicationsPageCopy } from '@/lib/cms/content';

const DAY = new Intl.DateTimeFormat('en-US', {
    month: 'long',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
});

/**
 * About → Publications: research and analysis built on the knowledge
 * graph, from the CMS (`publicationsPage` and the `publication` documents).
 * The dark hero (title, lead), then one row per report on the light
 * ground: the cover on the left, and the title, byline, summary, and View
 * Report on the right. A publication without a cover keeps the cover's
 * place, filled.
 */
const Publications = ({
    page,
    publications,
}: {
    page: PublicationsPageCopy;
    publications: Publication[];
}) => {
    const sectionRef = useReveal<HTMLElement>();

    return (
        <section ref={sectionRef} className={styles.section}>
            <PageHero tone="dark" boxMinHeight={260}>
                <h1 className={styles.title} data-reveal="text">
                    {page.title}
                </h1>
                <p className={styles.lead} data-reveal="text" style={revealIndex(1)}>
                    {page.lead}
                </p>
            </PageHero>

            <ul className={styles.list}>
                {publications.map((publication, index) => (
                    <li key={publication.key} className={styles.row} style={revealIndex(index)}>
                        {/* unoptimized: /cms-images serves a cover cut to its
                            box, or an SVG, which the image optimiser refuses. */}
                        {publication.cover ? (
                            <Image
                                src={publication.cover.src}
                                alt=""
                                width={publication.cover.width}
                                height={publication.cover.height}
                                unoptimized
                                className={styles.cover}
                            />
                        ) : (
                            <div className={`${styles.cover} ${styles.blank}`} />
                        )}
                        <div className={styles.body}>
                            <h2 className={styles.rowTitle}>{publication.title}</h2>
                            <p className={styles.byline}>
                                {publication.authors.join(', ')} –{' '}
                                {DAY.format(new Date(`${publication.date}T00:00:00Z`))}
                            </p>
                            <p className={styles.abstract}>{publication.summary}</p>
                            <Button
                                icon="arrow-up-right"
                                onClick={() => window.open(publication.href, '_blank', 'noopener')}
                            >
                                View Report
                            </Button>
                        </div>
                    </li>
                ))}
            </ul>

            <PageFade />
        </section>
    );
};

export default Publications;
