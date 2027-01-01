/**
 * What a drawn data card states about its values, for every surface that publishes them beside the
 * card.
 * Pure, so a slot read and a stored payload widget read alike.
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
    title: string;
    measure: string | null;
    lead: string | null;
    // As the More Info panel names them, without a computed card's inputs. `key` is the one a
    // Library artifact's stored citation uses, and `url` is the source's page on this site where it
    // has one.
    sources: { key: string; name: string; url: string | null; licence: string | null }[];
    // A computed card that credits no source credits DFO's calculation.
    computed: boolean;
    dataDate: string | null;
    rows: Row[];
    seriesHeading: 'Country' | 'Series';
    // Whether the slot's data file has exactly the periods of `rows`. The file of a key number with
    // a change also has the change's two basis periods, while the card's data has the headline's
    // value alone.
    rowsCoverFile: boolean;
};

export type ChartTable = {
    rows: Row[];
    totalRows: number;
    shownWindow: { start: string; end: string } | null;
    window: { start: string; end: string };
    seriesHeading: CardFacts['seriesHeading'];
    periodHeading: 'Year' | 'Period';
};

// Limits a canvas of many large cards to 1,500 rows of HTML.
const ROWS_PER_CARD = 250;
const ROWS_PER_PAGE = 1_500;

// The schema's cap on a description's lead.
const LEAD_MAX = 300;

const NAMES_LISTED = 8;

const VALUE_KEYS = new Set(['value', 'unit', 'period']);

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

const isValued = (row: readonly unknown[], { periodAt, valueAt }: Layout): boolean => {
    const value = row[valueAt];

    return typeof row[periodAt] === 'string' && typeof value === 'number' && Number.isFinite(value);
};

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

/** Read by column key, so charts, key numbers and tables read alike. A row's series joins the label
 *  columns that vary across the rows, as a table drawn as a chart names its bars, or every label
 *  column when none varies. */
export const rowsOf = (data: CardData): Row[] => [...rowsIn(data)];

/** A valued row with text in every label column makes a row whichever columns vary, so the first
 *  such row answers without building any other. */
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

const dataDateOf = (
    info: Parameters<typeof cardDataDates>[0],
    description: ReturnType<typeof cardDescription> | undefined,
): string | null =>
    [
        cardDataDates(info).lastRefreshed,
        description?.freshness.prepared,
        description?.freshness.computed,
    ].find(isoDate) ?? null;

// Each source once by key and name: two specs documented under one source page share a key, and
// stay apart under different names. A source takes the licence of its stored entry (`info.sources`)
// where the description states none. `cardSources` also leaves inputs out and keeps the order, so
// `credited` lines up with it.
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

export const cardCreditsOf = (info: CardInfo): Pick<CardFacts, 'sources' | 'computed'> => ({
    sources: sourcesOf(info, cardDescription(info)),
    computed: describedCredit(info.description)?.computed ?? false,
});

/** `CardFacts` without the rows and what they decide, so a caller that only names the card does not
 *  build them. */
export type CardText = Omit<CardFacts, 'rows' | 'seriesHeading' | 'rowsCoverFile'>;

export type CardStatement = Omit<CardText, 'title'>;

export const holdsData = (
    widget: Widget,
): widget is Exclude<Widget, { kind: 'text' }> & { data: CardData } =>
    widget.kind !== 'text' && !!widget.data;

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

export const citeTitleOf = (widget: Widget): string | null =>
    (widget.kind !== 'text' && widget.info && cardDescription(widget.info)?.cite.title) || null;

export const citeRetrievedOf = (widget: Widget): string | null =>
    (widget.kind !== 'text' && widget.info && cardDescription(widget.info)?.cite.retrieved) || null;

export const cardTextOf = (widget: Widget): CardText | null =>
    holdsData(widget) ? { title: widgetTitle(widget), ...cardStatementOf(widget.info) } : null;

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

// Compares the ends independently, so an interval can overlap shorter periods.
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

export type TableColumn = 'series' | 'period' | 'unit';

export type TableColumns = {
    shown: TableColumn[];
    // The one value every row has in each column left out, which the caption states once.
    shared: Partial<Record<TableColumn, string>>;
};

/** A column with one value on every row moves into the caption. The period column stays when the
 *  series column moves, so every row keeps a header that tells it apart. A unit column empty on
 *  every row is dropped. */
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

/** The most recent periods that fit whole, in the order of `rows`. When the newest period alone has
 *  more than `limit` rows, its first `limit` rows. */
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

/** The cards spend `perPage` in page order, so a card the page has no rows left for shows none. */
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

export const listOf = (names: readonly string[]): string => {
    const items =
        names.length > NAMES_LISTED
            ? [...names.slice(0, NAMES_LISTED), `${names.length - NAMES_LISTED} more`]
            : names;

    return items.length < 3
        ? items.join(' and ')
        : `${items.slice(0, -1).join(', ')}, and ${items.at(-1)}`;
};

/** "Source: <name> (<licence>)." or "Sources: <a> (<licence>), <b>, and <c>.", with a licence only
 *  where it is a named work. With no sources, "Source: DFO calculation." for a card DFO computed
 *  and null otherwise. */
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
