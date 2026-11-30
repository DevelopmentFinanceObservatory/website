/**
 * How a Library artifact's page cites it: per data card, the Short and
 * Reference list forms the card's More Info panel gives, built by the panel's
 * `citeForms`, with the page's address added for a live artifact as well as
 * a snapshot. Pure, so `node --test` reaches it; the page passes its own
 * address (`citableAddress`) and the cards it drew (`libraryChartData`).
 */

import { LIBRARY_AUTHOR, type LibraryArtifact } from './artifact.ts';
import { listOf } from '../share/cardFacts.ts';
import { citeForms, type PanelCite } from '../studio/descriptionBlocks.ts';

/** One citation in the two forms the panel shows, under `label`, the titles
 *  of the cards it cites, or null on a page with one citation. */
export type CardCitation = Pick<PanelCite, 'short' | 'full'> & { label: string | null };

/** The cards the page drew: the share's data card ids in page order
 *  (`dataIds`), and each drawn card's id and title. */
export type DrawnCards = {
    dataIds: readonly string[];
    charts: readonly { id: string; title: string }[];
};

// A moment's UTC calendar day (`2026-12-12`), the day the Library prints.
const utcDay = (moment: string | Date): string => new Date(moment).toISOString().slice(0, 10);

/**
 * The page's citations (`CardCitation`), cited from `citeAs`, the page's
 * address, and retrieved on `accessed`, a UTC day. The stored citations
 * (`cardCites`) are in the share's page order whether or not they name their
 * cards: `keyedCites` writes them in the order of `shownDataCardIds`, and a
 * row published before citations named their cards holds them in page order
 * by position. So the citations follow page order, read from the row as it
 * stands.
 *
 * A card whose source gives a citation cites it, as `World Bank (2026).
 * "World Development Indicators" [dataset].`. Any other card cites its own
 * sources with its title, else the artifact's sources, else its title alone.
 * An artifact that holds no card's citation gives one, of the artifact's
 * sources, or of the Observatory when it lists none, with the artifact's
 * title. Sources are listed as a source line lists them (`listOf`). A
 * snapshot is cited as a snapshot share is, with `(snapshot, data as of
 * <publish date>)` after the address.
 *
 * Cards whose citations read the same in both forms share one, at the place
 * of the first. With several citations, each is labelled with the titles of
 * its cards among those the page drew (`drawn`), listed in page order: a
 * card is the one its citation names when every stored citation names one,
 * else the id at its place in `dataIds`, as `storedCiteOf` in
 * src/lib/share/storedCredits.ts reads the row. A card the page could not
 * draw is "Card <place>".
 */
export const cardCitations = (
    artifact: Pick<LibraryArtifact, 'title' | 'mode' | 'publishedAt' | 'sources' | 'cardCites'>,
    citeAs: string,
    accessed: Date,
    drawn: DrawnCards,
): CardCitation[] => {
    const snapshot = artifact.mode === 'snapshot';
    const options = {
        retrievedOn: utcDay(accessed),
        snapshotUrl: snapshot ? citeAs : null,
        snapshotAsOf: snapshot ? utcDay(artifact.publishedAt) : null,
        pageUrl: snapshot ? null : citeAs,
    };
    const named = (names: readonly string[]) => (names.length > 0 ? listOf(names) : null);
    const artifactSources = named(artifact.sources.map((source) => source.name));
    const { cardCites } = artifact;
    const keyed = cardCites.every(({ card }) => card !== undefined);
    const titles = new Map(drawn.charts.map(({ id, title }) => [id, title]));
    const labelOf = (card: string | undefined, place: number): string =>
        (card !== undefined ? titles.get(card) : undefined) ?? `Card ${place + 1}`;
    const cites =
        cardCites.length > 0
            ? cardCites.map((stored, place) => ({
                  text:
                      'text' in stored
                          ? stored.text
                          : (named(stored.sources) ?? artifactSources ?? ''),
                  title: stored.title,
                  label: labelOf(keyed ? stored.card : drawn.dataIds[place], place),
              }))
            : [
                  {
                      text:
                          artifactSources ??
                          `${LIBRARY_AUTHOR} (${new Date(artifact.publishedAt).getUTCFullYear()})`,
                      title: artifact.title,
                      label: '',
                  },
              ];
    const merged = new Map<string, { short: string; full: string; labels: string[] }>();

    for (const { label, ...cite } of cites) {
        const { short, full } = citeForms({ cite }, options);
        const key = JSON.stringify([short, full]);
        const entry = merged.get(key) ?? { short, full, labels: [] };

        entry.labels.push(label);
        merged.set(key, entry);
    }

    return [...merged.values()].map(({ short, full, labels }) => ({
        label: merged.size > 1 ? listOf(labels) : null,
        short,
        full,
    }));
};
