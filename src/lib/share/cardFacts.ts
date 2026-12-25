/**
 * What a drawn data card states about its values, for every surface that
 * publishes them beside the card: its title, measure, lead sentence,
 * sources, data date and the rows of its values, and the table and source
 * line those make. Pure, so a slot read (`drawSlotCard`) and a stored
 * payload widget read alike.
 */

import { widgetTitle } from '../studio/widgetTitle.ts';
import {
    type CardData,
    type CardInfo,
    type CardValues,
    creditedSources,
    describedCredit,
    type Widget,
} from '../chat/widgets.ts';
import { cardDataDates } from '../studio/dataThrough.ts';
import type { Description } from '../studio/description.ts';
import { isInputSource } from '../studio/descriptionBlocks.ts';
import { cardDescription } from '../studio/infoPanel.ts';
import { sourcePath } from '../sources/url.ts';
import { clip, type Licence } from '../structuredData.ts';

export type Row = { series: string; period: string; value: number; unit: string | null };

export type CardFacts = {
    // The card's own title; a caller applies a title the share saved.
    title: string;
    measure: string | null;
    // The sentence the card's description opens with, trimmed; null when it
    // has none.
    lead: string | null;
    // The sources the card credits as its More Info panel names them
    // (`cardSources`), a computed card's inputs left out (`sourcesOf`), each
    // with the key a Library artifact's stored citation knows it by
    // (`sourceKey`) and its page on this site where it has one.
    sources: { key: string; name: string; url: string | null; licence: string | null }[];
    // Whether DFO computed the card, whose line credits DFO's calculation
    // when it credits no source.
    computed: boolean;
    // When the card's data last changed by the card's own account, as an ISO
    // 8601 date or time, or null when it says nothing.
    dataDate: string | null;
    // One row per value the card shows; empty when its data yields none.
    rows: Row[];
    seriesHeading: 'Country' | 'Series';
    // Whether the slot's data file holds exactly the periods of `rows`. For a
    // stat card, dfo-apis' export writes one frame row per distinct period
    // among the headline's and the change's two basis periods (`[from, to]`),
    // each with the frame's value there. A key number with a change thus
    // adds one row, or two when neither basis period is the headline's,
    // while its data holds the headline's value alone.
    rowsCoverFile: boolean;
};

/**
 * The table a card's rows make: the rows it shows (all of them until
 * `withRowBudget` cuts them) and how many the card holds, the periods the
 * shown rows span (null when it shows none) and all rows span, and its
 * headings.
 */
export type ChartTable = {
    rows: Row[];
    totalRows: number;
    shownWindow: { start: string; end: string } | null;
    window: { start: string; end: string };
    seriesHeading: CardFacts['seriesHeading'];
    periodHeading: 'Year' | 'Period';
};

// The rows one card's table shows, and the rows the page's tables show in
// all, so a canvas of many large cards renders at most 1,500 rows of HTML.
const ROWS_PER_CARD = 250;
const ROWS_PER_PAGE = 1_500;

// The schema's cap on a description's lead.
const LEAD_MAX = 300;

// Names a built list names before it counts the rest.
const NAMES_LISTED = 8;

const VALUE_KEYS = new Set(['value', 'unit', 'period']);

// The columns a row is read by: value, period and unit, and the label
// columns, every other one. Null when the columns hold no value or period.
const layoutOf = (columns: CardData['columns']) => {
    const keys = columns.map(({ key }) => key);
    const valueAt = keys.indexOf('value');
    const periodAt = keys.indexOf('period');

    return valueAt < 0 || periodAt < 0
        ? null
        : {
              valueAt,
              periodAt,
              unitAt: keys.indexOf('unit'),
              labels: keys.flatMap((key, index) => (VALUE_KEYS.has(key) ? [] : [index])),
          };
};

type Layout = NonNullable<ReturnType<typeof layoutOf>>;

// Whether `row` holds a period and a finite value.
const isValued = (row: readonly unknown[], { periodAt, valueAt }: Layout): boolean => {
    const value = row[valueAt];

    return typeof row[periodAt] === 'string' && typeof value === 'number' && Number.isFinite(value);
};

// One row per valued cell, in order, read by column key (`rowsOf`).
function* rowsIn({ columns, rows }: CardData): Generator<Row> {
    const layout = layoutOf(columns);

    if (!layout) {
        return;
    }

    const { labels, periodAt, valueAt, unitAt } = layout;
    const varying = labels.filter((index) => new Set(rows.map((row) => row[index])).size > 1);
    const named = varying.length ? varying : labels;

    for (const row of rows) {
        const series = named
            .flatMap((index) => (row[index] == null ? [] : [String(row[index])]))
            .join(' · ');
        const unit = unitAt < 0 ? null : row[unitAt];

        if (series && isValued(row, layout)) {
            yield {
                series,
                period: row[periodAt] as string,
                value: row[valueAt] as number,
                unit: typeof unit === 'string' ? unit : null,
            };
        }
    }
}

/**
 * One row per valued cell, read by column key, so a chart's columns (series,
 * period, value, unit), a key number's (its label, period, value, unit) and
 * a table's (its dimensions, then those) read alike. A row's series joins
 * the label columns that vary across the rows, as a table drawn as a chart
 * names its bars (`chartFromTable`), or every label column when none
 * varies.
 */
export const rowsOf = (data: CardData): Row[] => [...rowsIn(data)];

/**
 * Whether `values` make at least one row (`rowsOf`). A valued row with
 * text in every label column makes a row whichever columns vary, so the
 * first such row answers with no other row made. Only values with no such
 * row are read in full.
 */
export const hasRows = ({ columns, rows }: CardValues): boolean => {
    const layout = layoutOf(columns);

    if (!layout?.labels.length) {
        return false;
    }

    for (const row of rows) {
        if (
            isValued(row, layout) &&
            layout.labels.every((index) => row[index] != null && String(row[index]) !== '')
        ) {
            return true;
        }
    }

    return !rowsIn({ columns, rows: Array.from(rows) }).next().done;
};

const ISO_DATE = /^\d{4}-\d{2}-\d{2}(?:T[\d:.]+(?:Z|[+-]\d{2}:\d{2})?)?$/;

export const isoDate = (date: unknown): date is string =>
    typeof date === 'string' && ISO_DATE.test(date);

// When a card's data last changed: a legacy card's `last_refreshed`, else
// the date its description says its version was prepared or computed.
const dataDateOf = (
    info: Parameters<typeof cardDataDates>[0],
    description: ReturnType<typeof cardDescription> | undefined,
): string | null =>
    [
        cardDataDates(info).lastRefreshed,
        description?.freshness.prepared,
        description?.freshness.computed,
    ].find(isoDate) ?? null;

// The sources `info` credits (`creditedSources`), each once by its key and
// name, as `publishedCite` keeps them: two credited specs documented under
// one source page share a key, and stay apart under different names, as the
// card face names them (`sourceLine`). A described card's source
// links to its page on this site, else to the outside page of its stored
// entry (`info.sources`, matched by id or name), and takes that entry's
// licence where the description states none. `cardSources` lists the
// description's sources in order with its inputs left out, so `credited`
// lines up with it.
const sourcesOf = (info: CardInfo, description: Description | undefined): CardFacts['sources'] => {
    const credited = description?.sources.filter((source) => !isInputSource(source)) ?? [];
    const stored = info.sources ?? [];
    const facts = creditedSources(info).map(({ key, name, page, url, licence }, index) => {
        if (!description) {
            return { key, name, url, licence };
        }

        const source = credited[index];
        const entry = stored.find(
            ({ id, name: storedName }) =>
                (id !== null && id === source?.ref) || storedName === source?.label,
        );

        return {
            key,
            name,
            url: page ? sourcePath(page) : (entry?.url ?? null),
            licence: licence ?? entry?.licence ?? null,
        };
    });

    return facts.filter(
        ({ key, name }, index) =>
            facts.findIndex((fact) => fact.key === key && fact.name === name) === index,
    );
};

/** The sources `info` credits and whether DFO computed it, as a drawn card's
 *  facts give them (`cardFactsOf`), which a Library artifact stores for each
 *  card at publish (`publishedCite`). */
export const cardCreditsOf = (info: CardInfo): Pick<CardFacts, 'sources' | 'computed'> => ({
    sources: sourcesOf(info, cardDescription(info)),
    computed: describedCredit(info.description)?.computed ?? false,
});

/** What a drawn card states beside its rows: everything of `CardFacts`
 *  but the rows and what they decide, which a caller that only names the
 *  card and its sources reads without building them (`cardTextOf`). */
export type CardText = Omit<CardFacts, 'rows' | 'seriesHeading' | 'rowsCoverFile'>;

/** What a card's info states (`CardText` but the title, which the card's
 *  drawing decides). */
export type CardStatement = Omit<CardText, 'title'>;

/** Whether `widget` holds data, so its facts can be read: any card but a
 *  note, with `data`. */
export const holdsData = (
    widget: Widget,
): widget is Exclude<Widget, { kind: 'text' }> & { data: CardData } =>
    widget.kind !== 'text' && !!widget.data;

/** What a data card whose info is `info` states (`CardStatement`). */
export const cardStatementOf = (info: CardInfo | undefined): CardStatement => {
    const description = info && cardDescription(info);
    const credited = info ? cardCreditsOf(info) : { sources: [], computed: false };

    return {
        measure: description?.about.measure?.label ?? null,
        lead: clip(description?.lead?.trim() ?? '', LEAD_MAX) || null,
        ...credited,
        dataDate: dataDateOf(info, description),
    };
};

/** The title the citation of `widget`'s data gives its dataset, or null for a
 *  card whose description holds none. */
export const citeTitleOf = (widget: Widget): string | null =>
    (widget.kind !== 'text' && widget.info && cardDescription(widget.info)?.cite.title) || null;

/** The day `widget`'s data was read from its sources, as its description's
 *  citation states it, or null for a card that states none. */
export const citeRetrievedOf = (widget: Widget): string | null =>
    (widget.kind !== 'text' && widget.info && cardDescription(widget.info)?.cite.retrieved) || null;

/** What `widget` states beside its rows (`CardText`), or null for a note or
 *  a card that holds no data. */
export const cardTextOf = (widget: Widget): CardText | null =>
    holdsData(widget) ? { title: widgetTitle(widget), ...cardStatementOf(widget.info) } : null;

/**
 * What `widget` states about its values, or null for a note or a card that
 * holds no data. A chart, a table in any view and a key number carry their
 * values in `data`, whatever view a share saved; a key number's is its one
 * headline value. A card whose data yields no rows keeps its lead and
 * sources with `rows` empty.
 */
export const cardFactsOf = (widget: Widget): CardFacts | null => {
    const text = cardTextOf(widget);

    if (!text || !holdsData(widget)) {
        return null;
    }

    const rows = rowsOf(widget.data);
    const description = widget.info && cardDescription(widget.info);
    const countries = new Set(
        (description?.about.drawn?.dimensions ?? [])
            .flatMap(({ values }) => values ?? [])
            .filter(({ ref }) => /^(?:dcid:)?country\//.test(ref))
            .map(({ label }) => label.toLowerCase()),
    );

    return {
        ...text,
        rows,
        seriesHeading:
            rows.length && rows.every(({ series }) => countries.has(series.toLowerCase()))
                ? 'Country'
                : 'Series',
        rowsCoverFile: widget.kind !== 'key_number' || (!widget.stat?.change && !widget.change),
    };
};

// Compare the ends independently so an interval can overlap shorter periods.
const windowOf = (first: Row, rest: readonly Row[]): ChartTable['window'] => {
    let [start, end = start] = first.period.split('/');

    for (const { period } of rest) {
        const [from, to = from] = period.split('/');

        start = from < start ? from : start;
        end = to > end ? to : end;
    }

    return { start, end };
};

const periodHeadingOf = (rows: readonly Row[]): ChartTable['periodHeading'] =>
    rows.every(({ period }) => /^\d{4}$/.test(period)) ? 'Year' : 'Period';

/** The table `facts`' rows make, showing all of them, or null when it has
 *  none. */
export const chartTableOf = ({
    rows,
    seriesHeading,
}: Pick<CardFacts, 'rows' | 'seriesHeading'>): ChartTable | null => {
    const [first, ...rest] = rows;

    if (!first) {
        return null;
    }

    const window = windowOf(first, rest);

    return {
        rows,
        totalRows: rows.length,
        shownWindow: window,
        window,
        seriesHeading,
        periodHeading: periodHeadingOf(rows),
    };
};

/**
 * A table cell's value, grouped as en-GB writes it with every stored digit
 * kept, since the default cap of three fraction digits would round a value
 * the CSV holds whole. A value too small for twenty fraction digits, which
 * would read as 0, keeps the exponent JavaScript writes it with (1e-21).
 */
export const formatTableValue = (value: number): string => {
    const grouped = value.toLocaleString('en-GB', { maximumFractionDigits: 20 });

    return value !== 0 && /^-?0$/.test(grouped) ? String(value) : grouped;
};

export type TableColumn = 'series' | 'period' | 'unit';

export type TableColumns = {
    // The columns the table draws before its values, in order.
    shown: TableColumn[];
    // The one value every row holds in each column the table leaves out,
    // which its caption states once.
    shared: Partial<Record<TableColumn, string>>;
};

/**
 * Which label columns a table of `rows` draws. A column holding one value on
 * every row moves into the caption. The period column stays when the series
 * column moves, so every row keeps a header that tells it apart, and a unit
 * column empty on every row drops with nothing to state.
 */
export const tableColumnsOf = (rows: readonly Row[]): TableColumns => {
    const [first, ...rest] = rows;

    if (!first) {
        return { shown: ['series', 'period', 'unit'], shared: {} };
    }

    const constant = (column: TableColumn) => rest.every((row) => row[column] === first[column]);
    const shown: TableColumn[] = [];
    const shared: TableColumns['shared'] = {};
    const seriesShared = constant('series');

    if (seriesShared) {
        shared.series = first.series;
    } else {
        shown.push('series');
    }

    if (!seriesShared && constant('period')) {
        shared.period = first.period;
    } else {
        shown.push('period');
    }

    if (!constant('unit')) {
        shown.push('unit');
    } else if (first.unit) {
        shared.unit = first.unit;
    }

    return { shown, shared };
};

/**
 * The rows of `rows` a table of at most `limit` rows shows: the most recent
 * periods that fit whole, newest first by their end and then their start, in
 * `rows`' own order. When the newest period alone holds more than `limit`,
 * its first `limit` rows.
 */
export const recentRows = (rows: readonly Row[], limit: number): Row[] => {
    if (rows.length <= limit) {
        return [...rows];
    }

    const counts = new Map<string, number>();

    for (const { period } of rows) {
        counts.set(period, (counts.get(period) ?? 0) + 1);
    }

    const bounds = (period: string) => {
        const [from, to = from] = period.split('/');

        return { from, to };
    };
    const newestFirst = [...counts.keys()].toSorted((a, b) => {
        const [x, y] = [bounds(a), bounds(b)];

        return x.to === y.to ? y.from.localeCompare(x.from) : y.to.localeCompare(x.to);
    });
    const kept = new Set<string>();
    let taken = 0;

    for (const period of newestFirst) {
        const count = counts.get(period) ?? 0;

        if (taken + count > limit) {
            break;
        }

        kept.add(period);
        taken += count;
    }

    if (kept.size === 0) {
        const [newest] = newestFirst;

        return rows.filter(({ period }) => period === newest).slice(0, limit);
    }

    return rows.filter(({ period }) => kept.has(period));
};

/**
 * `cards` with each table cut to the rows `recentRows` keeps within
 * `perCard` rows and what is left of `perPage`, which the cards spend in page
 * order. A card the page has no rows left for shows none, and a card with no
 * rows spends none.
 */
export const withRowBudget = <Card extends Pick<ChartTable, 'rows' | 'shownWindow'>>(
    cards: readonly Card[],
    {
        perCard = ROWS_PER_CARD,
        perPage = ROWS_PER_PAGE,
    }: { perCard?: number; perPage?: number } = {},
): Card[] => {
    let left = perPage;

    return cards.map((card) => {
        const rows = recentRows(card.rows, Math.min(perCard, left));
        const [first, ...rest] = rows;

        left -= rows.length;

        return { ...card, rows, shownWindow: first ? windowOf(first, rest) : null };
    });
};

/** "a", "a and b", "a, b, and c", or the first eight and a count. */
export const listOf = (names: readonly string[]): string => {
    const items =
        names.length > NAMES_LISTED
            ? [...names.slice(0, NAMES_LISTED), `${names.length - NAMES_LISTED} more`]
            : names;

    return items.length < 3
        ? items.join(' and ')
        : `${items.slice(0, -1).join(', ')}, and ${items.at(-1)}`;
};

/**
 * "Source: <name> (<licence>)." for one source, "Sources: <a> (<licence>),
 * <b>, and <c>." for several, naming a licence only where it is a named
 * work. With no sources, "Source: DFO calculation." for a card DFO computed
 * and null otherwise.
 */
export const sourceLineOf = (
    sources: readonly { name: string; license?: Licence }[],
    { computed = false }: { computed?: boolean } = {},
): string | null => {
    const named = [
        ...new Set(
            sources.map(({ name, license }) =>
                typeof license === 'object' ? `${name} (${license.name})` : name,
            ),
        ),
    ];

    if (named.length) {
        return `${named.length === 1 ? 'Source' : 'Sources'}: ${listOf(named).replace(/\.$/, '')}.`;
    }

    return computed ? 'Source: DFO calculation.' : null;
};
