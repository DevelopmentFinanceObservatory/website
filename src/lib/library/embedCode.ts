/**
 * The text a Library artifact's embed code carries after its frame, which a
 * host page keeps in its own HTML (src/lib/studio/embedSnippet.ts), from the
 * cards the page shows (`libraryChartRead`).
 *
 * A chart, table or key number gets its card's lead sentence (a snapshot
 * only, since a live artifact's lead states one frame's values under a frame
 * that moves on) and source line, then links to the artifact's page ("Data
 * and sources" for a snapshot, "Latest data" for a live artifact) and to the
 * card's CSV. A snapshot's CSV is pinned to the card and frame the page's
 * table is drawn on; a live artifact's names no card or frame, so it serves
 * the slot's current file once the pinned frame has gone. A canvas gets one
 * source line for all its cards and the page link alone, since one sentence
 * cannot stand for a canvas. The line names the sources of every data card in
 * page order (`credits`), a stored card and a card whose read was refused by
 * those its citation kept, since the embed shows that card, and each source
 * once, matched by its key where both credits have one, with its licence
 * where any card states one. A card with no rows has no CSV link. When the
 * page's read of a card failed or was late (`complete` false) the text is
 * the page link alone, since the cards it has would credit only some of the
 * sources.
 *
 * Pure, with no React or `@/` imports, so `node --test` loads it.
 */

import { sourceLineOf } from '../share/cardFacts.ts';
import type { EmbedFallback } from '../studio/embedSnippet.ts';
import { artifactPath, type LibraryArtifact } from './artifact.ts';
import type { LibraryChartData } from './chartData.ts';

type EmbedArtifact = Pick<LibraryArtifact, 'slug' | 'kind' | 'mode'>;

type EmbedCharts = readonly Pick<LibraryChartData, 'lead' | 'sourceLine' | 'credits' | 'csvHref'>[];

// The query fields that pin the CSV route to one card and frame.
const PIN_FIELDS = ['component_id', 'revision', 'spec_id', 'content_version'];

// Any origin serves to resolve a path against.
const SITE = 'https://site.invalid';

// `href` with its card and frame pin taken off, keeping `card`.
const unpinned = (href: string): string => {
    const url = new URL(href, SITE);

    PIN_FIELDS.forEach((field) => url.searchParams.delete(field));

    return `${url.pathname}${url.search}`;
};

const isText = (line: string | null): line is string => !!line;

type Credits = LibraryChartData['credits'];

// Whether two credits name one source: by key where both have one, since
// a stored citation and a drawn card can name it differently, else by name,
// as a citation stored without keys does.
const sameSource = (a: Credits[number], b: Credits[number]): boolean =>
    a.key !== undefined && b.key !== undefined ? a.key === b.key : a.name === b.name;

// `credits` with each source once (`sameSource`), under the name and key of
// its first entry, holding the licence of the first entry that states one.
const merged = (credits: Credits): Credits => {
    const kept: Credits = [];

    for (const credit of credits) {
        const index = kept.findIndex((entry) => sameSource(entry, credit));
        const entry = kept[index];

        if (!entry) {
            kept.push(credit);
        } else {
            kept[index] = {
                ...entry,
                ...(entry.key === undefined && credit.key !== undefined ? { key: credit.key } : {}),
                ...(entry.license === undefined && credit.license !== undefined
                    ? { license: credit.license }
                    : {}),
            };
        }
    }

    return kept;
};

/** The route that answers `libraryEmbedText` for the artifact at `slug`
 *  with a longer wait for its cards than the page gives, which the page's
 *  Embed asks while its own text is not `complete`. */
export const libraryEmbedTextPath = (slug: string): string => `${artifactPath(slug)}/embed-text`;

/** The text after `artifact`'s frame, from `charts`, the cards its page
 *  shows, the sources every data card credits in page order (`credits`, by
 *  default the charts'), and whether the page read every card
 *  (`complete`). */
export const libraryEmbedText = (
    artifact: EmbedArtifact,
    charts: EmbedCharts,
    {
        complete,
        credits = charts.flatMap((chart) => chart.credits),
    }: { complete: boolean; credits?: Credits },
): EmbedFallback => {
    const snapshot = artifact.mode === 'snapshot';
    const page = {
        label: snapshot ? 'Data and sources' : 'Latest data',
        href: artifactPath(artifact.slug),
    };
    const [chart] = charts;

    if (complete && artifact.kind === 'canvas') {
        const line = sourceLineOf(merged(credits));

        return { lines: line ? [line] : [], links: [page], complete };
    }

    if (!complete || !chart) {
        return { lines: [], links: [page], complete };
    }

    const csv = chart.csvHref && (snapshot ? chart.csvHref : unpinned(chart.csvHref));

    return {
        lines: [snapshot ? chart.lead : null, chart.sourceLine].filter(isText),
        links: [page, ...(csv ? [{ label: 'CSV', href: csv }] : [])],
        complete,
    };
};
