/**
 * How a Library artifact's page cites it: per data card, the Short and
 * Reference list forms the card's More Info panel gives, built by the panel's
 * `citeForms`, with the page's address added for a live artifact as well as
 * a snapshot. Pure, so `node --test` reaches it; the page passes its own
 * address (`citableAddress`) and the cards it drew (`libraryPageData`).
 */

import { LIBRARY_AUTHOR, type LibraryArtifact } from './artifact.ts';
import { type Component, withdrawnItems } from '../components/client.ts';
import { drawingUnread } from '../components/shareChart.ts';
import { citeRetrievedOf, citeTitleOf, listOf } from '../share/cardFacts.ts';
import { citeForms, type PanelCite, utcDay } from '../studio/descriptionBlocks.ts';
import { widgetTitle } from '../studio/widgetTitle.ts';

/** One citation in the two forms the panel shows, under `label`, the titles
 *  of the cards it cites, or null on a page with one citation. */
export type CardCitation = Pick<PanelCite, 'short' | 'full'> & { label: string | null };

/** What dfo-apis answered for the cards the page shows: the share's data card
 *  ids in page order (`dataIds`, empty when the share was not read), each
 *  drawn card's id, title, the title its data is cited by (`citeTitleOf`) and
 *  the day its data was read (`citeRetrievedOf`), as served for this view, and
 *  the ids of the cards refused as withdrawn, or not known to stand, which are cited without a title. A card in neither list
 *  got no verdict. */
export type DrawnCards = {
    dataIds: readonly string[];
    charts: readonly {
        id: string;
        title: string;
        citeTitle: string | null;
        citeRetrieved: string | null;
    }[];
    withdrawn: readonly string[];
};

/**
 * What `component`, an artifact's page or its one card, drew for the artifact's
 * citations `cardCites`. A page's items name no card of the artifact, so a
 * citation is matched to the item served under its title, and one citation and
 * one item left over to each other. Any more left over cannot be told apart,
 * and their citations take no title, as a withdrawn card's do, unless none of
 * the items left had an answer.
 */
export const componentCards = (
    component: Component | null,
    cardCites: LibraryArtifact['cardCites'],
): DrawnCards => {
    const dataIds = cardCites.map(({ card }, place) => card ?? `card-${place + 1}`);

    if (!component) {
        return { dataIds, charts: [], withdrawn: [] };
    }

    const gone = new Set(withdrawnItems(component));
    const items = (component.kind === 'page' ? component.items : [component]).flatMap((item) => {
        if (typeof item === 'string') {
            return [{ withdrawn: gone.has(item), drawn: null }];
        }

        if (item.kind === 'note') {
            return [];
        }

        const title = item.title ?? (item.chart && widgetTitle(item.chart));

        // Without a title or its drawing, the card's title is not known.
        return [
            {
                withdrawn: false,
                drawn:
                    title === null && drawingUnread(item)
                        ? null
                        : {
                              title: title ?? '',
                              citeTitle: item.chart && citeTitleOf(item.chart),
                              citeRetrieved: item.chart && citeRetrievedOf(item.chart),
                          },
            },
        ];
    });
    const left = new Set(items);
    const matches = cardCites.map(({ title }) => {
        const match = [...left].find(
            ({ drawn }) => title && drawn && [drawn.title, drawn.citeTitle].includes(title),
        );

        if (match) left.delete(match);

        return match;
    });

    const open = matches.flatMap((match, place) => (match ? [] : [place]));
    const rest = [...left];

    if (open.length === 1 && rest.length === 1) {
        matches[open[0]] = rest[0];
    }

    const unread =
        rest.length >= open.length && rest.every((item) => !item.withdrawn && !item.drawn);

    return {
        dataIds,
        charts: matches.flatMap((match, place) =>
            match?.drawn ? [{ id: dataIds[place], ...match.drawn }] : [],
        ),
        withdrawn: dataIds.filter((_, place) => matches[place]?.withdrawn ?? !unread),
    };
};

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
 * sources with its title, else its title alone, since the artifact's sources
 * may belong to a sibling card. A drawn card's title is the one it is served
 * with now (`drawn`), since the stored one can state a figure of data
 * corrected since. A withdrawn card is cited by its sources with no title, or
 * by the Observatory when it lists none, and so is a card its share no longer
 * holds as a data card, as dfo-apis serves a stored card it withdrew. A card
 * with no verdict keeps its stored title, and so does the dataset a source's
 * citation names, which is not the card's words.
 * An artifact that holds no card's citation gives one, of the artifact's
 * sources, or of the Observatory when it lists none, with the artifact's
 * title. Sources are listed as a source line lists them (`listOf`). A
 * snapshot is cited as a snapshot share is, with `(snapshot, data as of
 * <date>)` after the address, the day the card's data was read from its
 * sources (`retrieved`), else `(snapshot of <date>)`, the day the artifact was
 * published. A live card's data can be newer than at publish, so it gives
 * `(data as of <date>)` only from the card as served now (`citeRetrieved`).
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
    const charts = new Map(drawn.charts.map((chart) => [chart.id, chart]));
    const withdrawn = new Set(drawn.withdrawn);
    const read = drawn.dataIds.length > 0;
    const held = (id: string) => !read || drawn.dataIds.includes(id);
    // Unnamed citations stand at their cards' places only while the share holds as many cards.
    const placed = keyed || !read || drawn.dataIds.length === cardCites.length;
    const observatory = `${LIBRARY_AUTHOR} (${new Date(artifact.publishedAt).getUTCFullYear()})`;
    const cites =
        cardCites.length > 0
            ? cardCites.map((stored, place) => {
                  const id = (keyed ? stored.card : drawn.dataIds[place]) ?? '';
                  const chart = placed ? charts.get(id) : undefined;
                  const own = withdrawn.has(id) || !placed || !held(id) ? '' : stored.title;
                  const title =
                      'text' in stored
                          ? chart?.citeTitle || stored.title
                          : (chart?.title.trim() ?? own);
                  const text = 'text' in stored ? stored.text : (named(stored.sources) ?? '');
                  const atPublish = 'text' in stored ? stored.retrieved : undefined;
                  const retrieved = snapshot ? atPublish : chart?.citeRetrieved;

                  return {
                      text: text || (title ? '' : observatory),
                      title,
                      ...(retrieved ? { retrieved } : {}),
                      label: chart?.title || `Card ${place + 1}`,
                  };
              })
            : [
                  {
                      text: artifactSources ?? observatory,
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
