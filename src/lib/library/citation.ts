/**
 * How a Library artifact's page cites it: per data card, the forms its More Info panel gives, with
 * the page's address added for a live artifact as well as a snapshot. Pure, so `node --test`
 * reaches it.
 */

import { LIBRARY_AUTHOR, type LibraryArtifact } from './artifact.ts';
import { type Component, isWithdrawnItem } from '../components/client.ts';
import { drawingUnread } from '../components/shareChart.ts';
import { citeRetrievedOf, citeTitleOf, listOf } from '../share/cardFacts.ts';
import { citeForms, type PanelCite, utcDay } from '../studio/descriptionBlocks.ts';
import { widgetTitle } from '../studio/widgetTitle.ts';

/** `label` is the titles of the cards it cites, or null on a page with one citation. */
export type CardCitation = Pick<PanelCite, 'short' | 'full'> & { label: string | null };

/**
 * What dfo-apis answered for the cards the page shows. `dataIds` is empty when the share was not
 * read. Withdrawn cards, and cards not known to stand, are cited without a title. A card in neither
 * list got no verdict.
 */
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
 * A page's items name no card of the artifact, so a citation is matched to the item served under
 * its title, and one citation and one item left over to each other. Any more left over cannot be
 * told apart, so their citations take no title, unless none of the items left had an answer.
 */
export const componentCards = (
    component: Component | null,
    cardCites: LibraryArtifact['cardCites'],
): DrawnCards => {
    const dataIds = cardCites.map(({ card }, place) => card ?? `card-${place + 1}`);

    if (!component) {
        return { dataIds, charts: [], withdrawn: [] };
    }

    const served = component.kind === 'page' ? component.items : [component];
    const items = served.flatMap((item, place) => {
        if (typeof item === 'string') {
            return [{ withdrawn: isWithdrawnItem(component, place), drawn: null }];
        }

        if (item.kind === 'note') {
            return [];
        }

        const title = item.title ?? (item.chart && widgetTitle(item.chart));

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
 * The page's citations, in page order, retrieved on `accessed`, a UTC day. A row published before
 * citations named their cards has them in page order by position.
 *
 * A drawn card takes the title it is served with, since the stored one can state a figure of data
 * corrected since. A withdrawn card, or one its share no longer has as a data card, is cited with
 * no title. A card with no verdict keeps its stored title. A card without a source's citation cites
 * its sources, and failing those its title alone, since the artifact's sources may belong to a
 * sibling card.
 *
 * A snapshot is dated by the day its data was read, else by its publication. A live card's data can
 * be newer than at publish, so it gives `(data as of <date>)` only from the card as served. Cards
 * whose citations read the same in both forms share one, at the place of the first.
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
    // Unnamed citations stand at their cards' places only while the share has as many cards.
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
