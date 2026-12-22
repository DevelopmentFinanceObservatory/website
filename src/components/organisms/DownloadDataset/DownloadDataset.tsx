'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef } from 'react';

import styles from './DownloadDataset.module.scss';
import { startDatasetNet } from './dataset-net';

import Button from '@/components/atoms/Button/Button';
import DataPrompt from '@/components/molecules/DataPrompt/DataPrompt';
import SectionHeading from '@/components/molecules/SectionHeading/SectionHeading';
import StatTiles from '@/components/molecules/StatTiles/StatTiles';
import { usePrefersReducedMotion } from '@/hooks/usePrefersReducedMotion';
import { revealIndex, useReveal } from '@/hooks/useReveal';
import type { DataPageCopy } from '@/lib/cms/content';
import { catalogueTiles, roundedCount, type SearchCatalogue } from '@/lib/search/catalogue';
import { handoffHref } from '@/lib/search/searchEvents';

// `catalogue` is the search catalogue the homepage loaded on the server, or
// null: its counts are the tiles and the indicator figure in the
// description. The chips and the tiles' labels are the Data page's, from the
// CMS.
const DownloadDataset = ({
    catalogue,
    suggestions,
    stats,
}: {
    catalogue: SearchCatalogue | null;
    suggestions: DataPageCopy['suggestions'];
    stats: DataPageCopy['stats'];
}) => {
    const router = useRouter();
    const sectionRef = useReveal<HTMLElement>();
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const tiles = catalogueTiles(catalogue, stats);
    const reducedMotion = usePrefersReducedMotion();

    // The net reads the motion preference itself when it starts (a still
    // frame, or the live field); it restarts whenever the reader flips it.
    useEffect(() => {
        if (!sectionRef.current || !canvasRef.current) {
            return;
        }

        return startDatasetNet(sectionRef.current, canvasRef.current);
    }, [sectionRef, reducedMotion]);

    return (
        <section
            ref={sectionRef}
            className={styles.section}
            aria-labelledby="download-dataset-title"
        >
            <canvas ref={canvasRef} className={styles.net} aria-hidden="true" />
            <div className={styles.intro}>
                <SectionHeading
                    id="download-dataset-title"
                    label="Download a Dataset"
                    title="Pulled from the DFO knowledge graph, shaped to your needs"
                    className={styles.headingBlock}
                />
                <div className={styles.aside} data-reveal-group="trigger">
                    <p className={styles.description} data-reveal="text" style={revealIndex(0)}>
                        Describe the data you need, tune your parameters, and export a clean
                        structured dataset
                        {catalogue &&
                            ` from ${roundedCount(catalogue.counts.indicators)} indicators`}
                        .
                    </p>
                    <Button
                        variant="dark"
                        icon="arrow-up-right"
                        data-reveal
                        style={revealIndex(1)}
                        onClick={() => router.push('/data/roadmap')}
                    >
                        View Roadmap
                    </Button>
                </div>
            </div>
            <div className={styles.prompt}>
                <DataPrompt
                    suggestions={suggestions}
                    onSubmit={(query, via) => router.push(handoffHref(query, via))}
                />
            </div>
            {tiles.length > 0 && (
                <div className={styles.tiles}>
                    <StatTiles stats={tiles} />
                </div>
            )}
        </section>
    );
};

export default DownloadDataset;
