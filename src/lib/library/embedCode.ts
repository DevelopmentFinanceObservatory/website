/**
 * The text a Library artifact's embed code carries after its frame, which a
 * host page keeps in its own HTML (src/lib/studio/embedSnippet.ts), from the
 * cards the page shows (`libraryChartData`).
 *
 * A chart, table or key number gets its card's lead sentence (a snapshot
 * only, since a live artifact's lead states one frame's values under a frame
 * that moves on) and source line, then links to the artifact's page ("Data
 * and sources" for a snapshot, "Latest data" for a live artifact) and to the
 * card's CSV, pinned to the card and frame the page's table is drawn on. A
 * canvas gets one source line for all its cards and the page link alone,
 * since one sentence cannot stand for a canvas. A card with no rows has no
 * CSV link.
 *
 * Pure, with no React or `@/` imports, so `node --test` loads it.
 */

import { sourceLineOf } from '../share/cardFacts.ts';
import type { EmbedFallback } from '../studio/embedSnippet.ts';
import { artifactPath, type LibraryArtifact } from './artifact.ts';
import type { LibraryChartData } from './chartData.ts';

type EmbedArtifact = Pick<LibraryArtifact, 'slug' | 'kind' | 'mode'>;

export type EmbedText = Pick<EmbedFallback, 'lines' | 'links'>;

type EmbedCharts = readonly Pick<LibraryChartData, 'lead' | 'sourceLine' | 'credits' | 'csvHref'>[];

const isText = (line: string | null): line is string => !!line;

/** The text after `artifact`'s frame, from `charts`, the cards its page
 *  shows. */
export const libraryEmbedText = (artifact: EmbedArtifact, charts: EmbedCharts): EmbedText => {
    const snapshot = artifact.mode === 'snapshot';
    const page = {
        label: snapshot ? 'Data and sources' : 'Latest data',
        href: artifactPath(artifact.slug),
    };

    if (artifact.kind === 'canvas') {
        const line = sourceLineOf(charts.flatMap(({ credits }) => credits));

        return { lines: line ? [line] : [], links: [page] };
    }

    const [chart] = charts;

    if (!chart) {
        return { lines: [], links: [page] };
    }

    return {
        lines: [snapshot ? chart.lead : null, chart.sourceLine].filter(isText),
        links: [page, ...(chart.csvHref ? [{ label: 'CSV', href: chart.csvHref }] : [])],
    };
};
