/**
 * The search catalogue (`GET /internal/search/catalogue`, and `?place=<dcid>` for
 * one country): the counts behind the scope line and the example sentences
 * the starting point, a declined answer and the idle prompt's chips offer.
 * Every example has been checked to resolve, so a click runs it as a search.
 *
 * The page reads the whole catalogue on the server (catalogueLoader.ts) and
 * a country's on the client (placeCatalogue.ts). With
 * neither, the starting point keeps its scope line without counts and offers
 * no examples.
 */

/** One example sentence: a checked template filled with a place. */
export type CatalogueExample = {
    text: string;
    template: string;
    stat_var: string;
    place: string;
};

/** The donors and recipients of the aid data, and its first and last years. */
export type AidCounts = {
    donors: number;
    recipients: number;
    years: { first: number; last: number } | null;
};

/** What DFO holds as a whole. `indicators` counts the StatVars search can
 *  serve and `datasets` the source datasets behind them. The page shows no
 *  split by origin, so it reads no `by_origin`. */
export type CatalogueCounts = {
    indicators: number;
    datasets: number;
    publishers: number;
    countries: number;
    aid: AidCounts;
};

/** What DFO holds of one country. */
export type PlaceCounts = {
    publishers: number;
    variables: number;
    aid: AidCounts;
};

/** The whole catalogue (`GET /internal/search/catalogue`). */
export type SearchCatalogue = {
    catalogue_version: string;
    counts: CatalogueCounts;
    examples: CatalogueExample[];
};

/** One country's catalogue (`?place=`): its counts, and the examples with
 *  data there, filled with its name. */
export type PlaceCatalogue = Omit<SearchCatalogue, 'counts'> & { counts: PlaceCounts };

/** The starting point's own question. Asked as a search, it shows the
 *  starting point from the catalogue the page already holds, with no search
 *  call. */
export const STARTING_POINT_QUERY = 'What data do you have?';

/** How many examples a declined out_of_scope answer offers. */
export const DECLINED_EXAMPLE_COUNT = 3;

const isCount = (value: unknown): value is number =>
    typeof value === 'number' && Number.isFinite(value);

const isExample = (value: unknown): value is CatalogueExample => {
    const example = value as Partial<CatalogueExample> | null;

    return (
        typeof example?.text === 'string' &&
        example.text.trim() !== '' &&
        typeof example.template === 'string' &&
        typeof example.stat_var === 'string' &&
        typeof example.place === 'string'
    );
};

type CatalogueBody = {
    catalogue_version?: unknown;
    counts?: {
        publishers?: unknown;
        countries?: unknown;
        indicators?: unknown;
        datasets?: unknown;
        variables?: unknown;
        aid?: unknown;
    };
    examples?: unknown;
};

const parseAid = (body: unknown): AidCounts | null => {
    const aid = body as { donors?: unknown; recipients?: unknown; years?: unknown } | null;
    const years = aid?.years as { first?: unknown; last?: unknown } | null | undefined;

    if (!isCount(aid?.donors) || !isCount(aid.recipients)) {
        return null;
    }

    if (years === null) {
        return { donors: aid.donors, recipients: aid.recipients, years: null };
    }

    return isCount(years?.first) && isCount(years.last)
        ? {
              donors: aid.donors,
              recipients: aid.recipients,
              years: { first: years.first, last: years.last },
          }
        : null;
};

/**
 * A catalogue body read off the wire, with `scoped` as the count that tells
 * the whole catalogue (`countries`) from one country's (`variables`), or null
 * when the body is not one. An example missing a field is dropped, since the
 * rest still run.
 */
const parseBody = (body: unknown, scoped: 'countries' | 'variables') => {
    const catalogue = body as CatalogueBody | null;
    const counts = catalogue?.counts;
    const aid = parseAid(counts?.aid);

    if (
        typeof catalogue?.catalogue_version !== 'string' ||
        !isCount(counts?.publishers) ||
        !isCount(counts[scoped]) ||
        !aid ||
        !Array.isArray(catalogue.examples)
    ) {
        return null;
    }

    return {
        catalogue_version: catalogue.catalogue_version,
        publishers: counts.publishers,
        scoped: counts[scoped],
        aid,
        examples: catalogue.examples.filter(isExample),
    };
};

/** The whole catalogue read off the wire, or null when the body is not one. */
export function parseCatalogue(body: unknown): SearchCatalogue | null {
    const read = parseBody(body, 'countries');
    const counts = (body as CatalogueBody | null)?.counts;

    if (!read || !isCount(counts?.indicators) || !isCount(counts.datasets)) {
        return null;
    }

    return {
        catalogue_version: read.catalogue_version,
        counts: {
            publishers: read.publishers,
            countries: read.scoped,
            indicators: counts.indicators,
            datasets: counts.datasets,
            aid: read.aid,
        },
        examples: read.examples,
    };
}

/** One country's catalogue read off the wire, or null when the body is not
 *  one. */
export function parsePlaceCatalogue(body: unknown): PlaceCatalogue | null {
    const read = parseBody(body, 'variables');

    return (
        read && {
            catalogue_version: read.catalogue_version,
            counts: { publishers: read.publishers, variables: read.scoped, aid: read.aid },
            examples: read.examples,
        }
    );
}

/** The idle prompt's chips: every example. */
export function catalogueChips(catalogue: SearchCatalogue | null): string[] {
    return (catalogue?.examples ?? []).map((example) => example.text);
}

/** A count with thousands separators: 112,866. */
export const formatCount = (value: number): string => value.toLocaleString('en-GB');

// `en` writes millions as `1M`, where `en-GB` writes `1m`.
const compactFormat = new Intl.NumberFormat('en', { notation: 'compact' });

/** A count of 1,000 or more floored to one significant figure in compact
 *  form, with a `+` when the floor drops part of it: 112,866 reads `100K+`,
 *  100,000 reads `100K`. A smaller count reads exactly. */
export function roundedCount(count: number): string {
    if (count < 1000) {
        return formatCount(count);
    }

    const magnitude = 10 ** Math.floor(Math.log10(count));
    const floored = Math.floor(count / magnitude) * magnitude;

    return `${compactFormat.format(floored)}${floored < count ? '+' : ''}`;
}

const publisherCount = (publishers: number): string =>
    `${formatCount(publishers)} ${publishers === 1 ? 'publisher' : 'publishers'}`;

const variableCount = (variables: number): string =>
    `${formatCount(variables)} ${variables === 1 ? 'variable' : 'variables'}`;

/** The starting point's scope line for the whole catalogue. With no counts,
 *  the line still says what DFO holds. */
export function scopeLine(counts: CatalogueCounts | null): string {
    const subject = 'DFO holds aid, debt and development data';

    return counts
        ? `${subject} from ${publisherCount(counts.publishers)}, covering ${formatCount(counts.countries)} countries.`
        : `${subject}.`;
}

/** The starting point's scope line for one country, from its `?place=`
 *  counts: the variables with data there and the publishers behind them. With no counts, the line still says what DFO holds there. A null label
 *  names the place as "there", for a reader that holds only its dcid. */
export function placeScopeLine(counts: PlaceCounts | null, placeLabel: string | null): string {
    const subject = `DFO holds aid, debt and development data ${placeLabel === null ? 'there' : `on ${placeLabel}`}`;

    return counts
        ? `${subject}, with ${variableCount(counts.variables)} from ${publisherCount(counts.publishers)}.`
        : `${subject}.`;
}

/** A catalogue callout's scope line: at a place, its counts from the place's
 *  catalogue, which names the place by dcid alone; with none, the whole
 *  catalogue's. */
export function calloutScopeLine(
    place: string | null,
    whole: SearchCatalogue | null,
    placeCatalogue: PlaceCatalogue | null,
): string {
    return place
        ? placeScopeLine(placeCatalogue?.counts ?? null, null)
        : scopeLine(whole?.counts ?? null);
}

/**
 * The examples a declined out_of_scope answer offers: the first `count`
 * filled with the confirmed country when its catalogue has any, otherwise
 * the first `count` of the whole catalogue.
 */
export function declinedExamples(
    catalogue: SearchCatalogue | null,
    placeCatalogue: PlaceCatalogue | null,
    count = DECLINED_EXAMPLE_COUNT,
): CatalogueExample[] {
    const placed = placeCatalogue?.examples ?? [];

    return (placed.length > 0 ? placed : (catalogue?.examples ?? [])).slice(0, count);
}

/** The reach of DFO's aid data: "Its aid data covers 169 donors and 205
 *  recipients, from 1973 to 2024." Without years the sentence stops at the
 *  recipients; without aid counts there is no sentence. */
export function aidLine(aid: AidCounts | null): string | null {
    if (!aid) {
        return null;
    }

    const parties = `Its aid data covers ${formatCount(aid.donors)} donors and ${formatCount(aid.recipients)} recipients`;

    return aid.years ? `${parties}, from ${aid.years.first} to ${aid.years.last}.` : `${parties}.`;
}

/** The stat tiles: indicators, then publishers or source datasets, or none
 *  without a catalogue. /data and the homepage show publishers, because
 *  beside "Build a Dataset" a dataset count reads as the number of tables a
 *  reader can make. The Studio landing's data drawer shows datasets, which
 *  its publisher list breaks down. */
export function catalogueTiles(
    catalogue: Pick<SearchCatalogue, 'counts'> | null,
    second: 'publishers' | 'datasets',
): { value: string; label: string }[] {
    if (!catalogue) {
        return [];
    }

    return [
        { value: roundedCount(catalogue.counts.indicators), label: 'Indicators' },
        second === 'publishers'
            ? { value: formatCount(catalogue.counts.publishers), label: 'Publishers' }
            : { value: formatCount(catalogue.counts.datasets), label: 'Datasets' },
    ];
}
