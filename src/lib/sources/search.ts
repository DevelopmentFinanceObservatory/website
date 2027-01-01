/**
 * The Sources page's filters and its summary line. Text (`?q=`), publishers (`?publisher=`, joined
 * by `|`) and provenance (`?via=`) combine, so a card must pass all three.
 * The page also reads an older `?filter=`, a comma-separated list of Data Commons ids and publisher
 * dcids.
 */

import { provenanceName } from '../dataCommons.ts';
import type { DataCommonsRef } from '../search/types.ts';

import type { Filterable } from './filters.ts';

export type Provenance = DataCommonsRef['id'];

export type ProvenanceGroup = { id: Provenance; label: string; count: number };

/** `publishers` has names, since the graph can have two nodes for one publisher (WHO has one on
 *  each Data Commons) and a reader picks the name. */
export type SourceFilters = { q: string; via: Provenance | null; publishers: readonly string[] };

// Publisher names can have commas ("Central Statistics Office (CSO), Ireland"), so the URL joins
// them with a bar. Each name escapes `%` and `|` first, so a name with a bar survives.
const PUBLISHER_SEPARATOR = '|';

const escapeName = (name: string): string =>
    name.replace(/[%|]/g, (char) => (char === '%' ? '%25' : '%7C'));

const unescapeName = (part: string): string =>
    part.replace(/%(25|7C)/gi, (_, code: string) => (code === '25' ? '%' : '|'));

const PROVENANCE_ORDER: Provenance[] = ['dfo', 'base', 'un_system'];

const rank = (id: Provenance): number => {
    const index = PROVENANCE_ORDER.indexOf(id);

    return index === -1 ? PROVENANCE_ORDER.length : index;
};

const collate = (a: string, b: string) => a.localeCompare(b, 'en');

export const publisherName = (card: Filterable): string => card.publisher || card.family;

export const provenanceLabel = provenanceName;

export const provenanceGroups = (cards: readonly Filterable[]): ProvenanceGroup[] => {
    const groups = new Map<Provenance, ProvenanceGroup>();

    for (const card of cards) {
        const group = groups.get(card.dataCommons.id);

        if (group) {
            group.count += 1;
        } else {
            groups.set(card.dataCommons.id, {
                id: card.dataCommons.id,
                label: provenanceLabel(card.dataCommons),
                count: 1,
            });
        }
    }

    return [...groups.values()].sort((a, b) => rank(a.id) - rank(b.id));
};

// Lower-cased with whitespace folded, so "world  bank" finds "World Bank".
const fold = (text: string): string => text.trim().toLowerCase().replace(/\s+/g, ' ');

export const matchesQuery = (card: Filterable, q: string): boolean => {
    const needle = fold(q);

    return (
        needle === '' ||
        fold(card.title).includes(needle) ||
        fold(publisherName(card)).includes(needle)
    );
};

/** By provenance, then the Observatory's own imports in their given order, and a Data Commons'
 *  cards by publisher then title, so one publisher's sources sit together. */
export const filterCards = <Card extends Filterable>(
    cards: readonly Card[],
    { q, via, publishers }: SourceFilters,
): Card[] =>
    cards
        .map((card, position) => ({ card, position }))
        .filter(
            ({ card }) =>
                (via === null || card.dataCommons.id === via) &&
                (publishers.length === 0 || publishers.includes(publisherName(card))) &&
                matchesQuery(card, q),
        )
        .sort((a, b) => {
            const byProvenance = rank(a.card.dataCommons.id) - rank(b.card.dataCommons.id);
            const byPosition = a.position - b.position;

            if (byProvenance !== 0) {
                return byProvenance;
            }

            if (a.card.dataCommons.id === 'dfo') {
                return byPosition;
            }

            return (
                collate(publisherName(a.card), publisherName(b.card)) ||
                collate(a.card.title, b.card.title) ||
                byPosition
            );
        })
        .map(({ card }) => card);

export const summaryLine = (
    visible: readonly Filterable[],
    picked = false,
    via: string | null = null,
): string => {
    if (visible.length === 0) {
        return 'No sources match.';
    }

    const publishers = picked ? new Set(visible.map(publisherName)).size : 0;
    const from =
        publishers > 0
            ? ` from ${publishers} ${publishers === 1 ? 'publisher' : 'publishers'}`
            : '';
    const sources = `${visible.length} ${visible.length === 1 ? 'source' : 'sources'}${from}`;

    return via ? `${sources} via ${via}.` : `${sources}.`;
};

export type PublisherOption = { label: string; count: number };

/**
 * The publishers whose name has the query, most sources first and then by name. A row stands for a
 * name, so the graph's two nodes for one publisher make one row.
 * A picked name the query or the cards would leave out comes first, so a reader can untick it, and
 * counts 0 when it has no cards here.
 */
export const publisherOptions = (
    cards: readonly Filterable[],
    q: string,
    picked: readonly string[] = [],
): PublisherOption[] => {
    const needle = fold(q);
    const options = new Map<string, PublisherOption>();

    for (const card of cards) {
        const label = publisherName(card);
        const option = options.get(label) ?? { label, count: 0 };

        option.count += 1;
        options.set(label, option);
    }

    const matches = (label: string) => needle === '' || fold(label).includes(needle);
    const hiddenPicks = picked
        .filter((label) => !options.has(label) || !matches(label))
        .map((label) => options.get(label) ?? { label, count: 0 });
    const listed = [...options.values()]
        .filter((option) => matches(option.label))
        .sort((a, b) => b.count - a.count || collate(a.label, b.label));

    return [...hiddenPicks, ...listed];
};

export const togglePublisher = (publishers: readonly string[], name: string): string[] =>
    publishers.includes(name)
        ? publishers.filter((publisher) => publisher !== name)
        : [...publishers, name];

export const parseVia = (raw: string | null, cards: readonly Filterable[]): Provenance | null =>
    raw && cards.some((card) => card.dataCommons.id === raw) ? (raw as Provenance) : null;

/** Untrimmed: the reader's own text. */
export const parseQuery = (raw: string | null): string => raw ?? '';

export const parsePublishers = (raw: string | null, cards: readonly Filterable[]): string[] => {
    const known = new Set(cards.map(publisherName));
    const names = (raw ?? '').split(PUBLISHER_SEPARATOR).map(unescapeName);

    return [...new Set(names)].filter((name) => name !== '' && known.has(name));
};

export const serializePublishers = (publishers: readonly string[]): string | null =>
    publishers.length > 0 ? publishers.map(escapeName).join(PUBLISHER_SEPARATOR) : null;

/** A lone Data Commons id is a provenance. Otherwise each publisher dcid picks that publisher by
 *  name, and a Data Commons id in the list is dropped, because a provenance narrows the picks while
 *  a list unions them. A list with no known publisher is no filter. */
export const legacyFilter = (
    raw: string | null,
    cards: readonly Filterable[],
): Partial<SourceFilters> => {
    const ids = (raw ?? '')
        .split(',')
        .map((id) => id.trim())
        .filter(Boolean);
    const via = ids.length === 1 ? parseVia(ids[0]!, cards) : null;

    if (via) {
        return { via };
    }

    const publishers = [
        ...new Set(
            ids.flatMap((id) => cards.filter((card) => card.family === id).map(publisherName)),
        ),
    ];

    return publishers.length > 0 ? { publishers } : {};
};
