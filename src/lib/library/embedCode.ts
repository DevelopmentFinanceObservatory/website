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
 * page order (`credits`), a stored card and a card whose read drew no chart by
 * the credits stored for it at publish, since the embed shows that card, and
 * each source once by its name, as the card face counts it (`merged`), with
 * its licence where any card states one. A card with no rows has no CSV
 * link. When the page's read of a card failed or was late (`complete` false)
 * the text is the page link alone, since the cards it has would credit only
 * some of the sources.
 *
 * Pure, with no React or `@/` imports, so `node --test` loads it.
 */

import { sourceLineOf } from '../share/cardFacts.ts';
import type { EmbedFallback } from '../studio/embedSnippet.ts';
import { artifactPath, type LibraryArtifact } from './artifact.ts';
import type { LibraryChartData } from './chartData.ts';
import { sourceName } from './publish.ts';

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

// `credits` with each source once by its name as the Library keeps it
// (`sourceName`), so a stored credit's cut name matches its drawn one, and
// two sources documented under one key with different names stay apart, as
// the card face keeps them. A source takes the name of its first drawn entry
// (a stored entry's name is the cut one), else of its first entry, and the
// licence of the first entry that states one.
const merged = (credits: Credits): Credits => {
    const kept = new Map<string, Credits[number]>();

    for (const credit of credits) {
        const id = sourceName(credit.name);
        const entry = kept.get(id);

        if (!entry) {
            kept.set(id, credit);
            continue;
        }

        const named = entry.stored && !credit.stored ? credit : entry;
        const license = entry.license ?? credit.license;

        kept.set(id, license === undefined ? named : { ...named, license });
    }

    return [...kept.values()];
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
