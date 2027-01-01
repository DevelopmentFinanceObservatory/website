import { asRecord } from '../asRecord.ts';
import { isComputedBy, isInputSource } from '../studio/descriptionBlocks.ts';
import {
    cardDescription,
    type CardSourceEntry,
    cardSources,
    sourceKey,
} from '../studio/infoPanel.ts';
import { type Figure, figureCell, type StatValue } from '../studio/statFace.ts';
import type { Warning } from '../search/v2/types.ts';
import { warningsOf } from '../search/v2/warnings.ts';
import type { CardChanges, HeldPeriod, PlanStepLink, UnitChange } from '../studio/wire.ts';

export type CardSource = {
    id: string | null;
    name: string;
    licence: string | null;
    url: string | null;
    retrieved: string | null;
};

export type CardInfo = {
    label: string;
    sourceId: string | null;
    sourceName: string | null;
    sourceCount: number;
    indicatorCount: number;
    years: { start: string; end: string } | null;
    // `latestPeriods` is N for a window of the latest N periods. Each is absent where the platform
    // gave none.
    periodMode?: 'fixed' | 'rolling';
    periodStart?: string;
    periodEnd?: string;
    latestPeriods?: number;
    periodGrain?: 'year' | 'month' | 'day';
    unit: string | null;
    // Present only on older cards, whose More Info lists them one by one.
    indicators?: { id: string; name: string; description: string }[];
    licence: string | null;
    dataThrough: string | null;
    lastRefreshed: string | null;
    // Partial or projected periods the card's data has or was held back from.
    held?: HeldPeriod[];
    citation?: string | null;
    sources?: CardSource[];
    leftOut?: string[];
    leftOutCodes?: string[];
    // A saved card has whatever JSON was saved, and its description or `leftOut` can word a warning
    // too, so read them through `cardWarnings`.
    warnings?: Warning[];
    // Absent on older cards. A saved card has whatever JSON was saved, so read it through
    // `cardDescription`.
    description?: unknown;
};

export type CardRef = { component_id: string; revision: number };

export type FrameRef = { spec_id: string; content_version: string };

export const sameFrame = (a: FrameRef | null, b: FrameRef | null): boolean =>
    a?.spec_id === b?.spec_id && a?.content_version === b?.content_version;

/**
 * Unrounded. A column's `key` is `series`, `period`, `value`, `unit`, or a table's own dimension
 * key. A cell is `null` where the card shows none.
 */
export type CardData = {
    columns: { key: string; label: string }[];
    rows: (string | number | null)[][];
};

/** Rows can be made one at a time as they are iterated, so a reader of the first need not make
 *  the rest. */
export type CardValues = {
    columns: CardData['columns'];
    rows: Iterable<CardData['rows'][number]>;
};

export type KeyNumberWidget = {
    kind: 'key_number';
    id: string;
    label: string;
    value: string;
    unit?: string;
    // A card saved before this was kept has none, and its face reads `value`, `unit`, `period` and
    // `change`.
    stat?: StatValue;
    period?: string;
    change?: string;
    ref?: CardRef;
    frame?: FrameRef;
    data?: CardData;
    source?: string;
    info?: CardInfo;
    // Absent when the card's readings are not one convertible spec.
    unitChange?: UnitChange;
    // Absent when the card draws anything but one retrieval's frame.
    cardChanges?: CardChanges;
    planStep?: PlanStepLink;
};

export type ValueAxis = { log?: true; min?: number; max?: number };

export type ChartWidget = {
    kind: 'chart';
    id: string;
    chartType: 'line' | 'bar';
    title: string;
    unit?: string;
    categories: string[];
    series: { label: string; values: (number | null)[] }[];
    horizontal?: boolean;
    /** The values are ranks, 1 being first. A line has rank 1 at the top. */
    ordinal?: true;
    valueAxis?: ValueAxis;
    ref?: CardRef;
    frame?: FrameRef;
    data?: CardData;
    source?: string;
    info?: CardInfo;
    unitChange?: UnitChange;
    cardChanges?: CardChanges;
    planStep?: PlanStepLink;
};

export type TableWidget = {
    kind: 'table';
    id: string;
    title: string;
    columns: string[];
    rows: (string | Figure)[][];
    /** The column of series names, the only one whose shared words may move to the caption. */
    namesColumn?: number;
    /** Pivoted from series: the cells are values, so the unit goes to the caption and the table
     *  may be shown transposed. */
    series?: true;
    ref?: CardRef;
    frame?: FrameRef;
    data?: CardData;
    source?: string;
    info?: CardInfo;
    unitChange?: UnitChange;
    cardChanges?: CardChanges;
    planStep?: PlanStepLink;
};

// The user's own note. It never comes from the agent and has no data or source.
export type TextWidget = {
    kind: 'text';
    id: string;
    title: string;
    body: string;
    source?: undefined;
    info?: undefined;
};

export type Widget = KeyNumberWidget | ChartWidget | TableWidget | TextWidget;

// Series names can have long parentheticals ("… (current US$)"), which chart category labels drop.
const shortLabel = (label: string): string => label.replace(/\s*\(.*?\)/g, '').trim() || label;

/** "Sources: OECD CRS +1 more", or "Source: DFO calculation" for a computed card that credits no
 *  source. */
export type SourceCredit = {
    lead: string;
    first: string | null;
    more: number;
};

// The count the harness appends, as in "IDS; WDI · 2 indicator(s)", and the label of a frame that
// names no source.
const LABEL_COUNT = /\s*·\s*\d+ indicators?(?:\(s\))?$/;
const UNKNOWN_SOURCE = 'Unknown source';

const labelSources = (label: string): string | null => {
    const name = label.replace(LABEL_COUNT, '').trim();

    return name && name !== UNKNOWN_SOURCE ? name : null;
};

// From the stored JSON without a full read. A computed version's inputs record what it read and
// credit no one.
export const describedCredit = (
    description: unknown,
): { computed: boolean; names: string[] } | null => {
    const stored = asRecord(description);

    if (!stored) {
        return null;
    }

    const sources = Array.isArray(stored['sources']) ? stored['sources'] : [];
    const cite = asRecord(stored['cite']);

    return {
        computed: isComputedBy(
            asRecord(stored['describes'])?.['kind'],
            cite?.['id'],
            cite?.['inputs'],
        ),
        names: sources.flatMap((value) => {
            const source = asRecord(value);
            const label = source?.['label'];

            return source && typeof label === 'string' && label && !isInputSource(source)
                ? [label]
                : [];
        }),
    };
};

/** A card whose description the reader refuses credits each name the description gives, so a
 *  computed card's inputs stay out there too. */
export const creditedSources = (info: CardInfo): CardSourceEntry[] => {
    const entries = cardSources(info);
    const credit = describedCredit(info.description);

    if (!credit || cardDescription(info)) {
        return entries;
    }

    return [...new Set(credit.names)].flatMap((name) => {
        const named = entries.filter((entry) => entry.name === name);

        return named.length > 0
            ? named
            : [
                  {
                      key: sourceKey({ page: null, lookup: null, name }),
                      name,
                      page: null,
                      url: null,
                      licence: null,
                  },
              ];
    });
};

export const creditedNames = ({ source, info }: Pick<TableWidget, 'source' | 'info'>): string[] => {
    const names = info ? creditedSources(info).map(({ name }) => name) : [];

    return names.length > 0 ? [...new Set(names)] : source ? [source] : [];
};

/** A card without a description falls back to its stored source name, then to its attribution
 *  label. */
export const firstCreditName = (info: CardInfo): string | null => {
    const described = describedCredit(info.description);
    const [first] = creditedSources(info);

    if (first) {
        return first.name;
    }

    if (described) {
        return described.computed ? 'DFO calculation' : null;
    }

    return info.sourceName ?? labelSources(info.label);
};

/** A card saved before its sources were kept has only one of them, so it gives its stored count
 *  when that is more than one. */
export const sourceDetail = (
    info: CardInfo,
): { label: 'Source' | 'Sources'; value: string } | null => {
    const names = new Set(creditedSources(info).map(({ name }) => name));
    const count =
        !info.sources && !describedCredit(info.description)
            ? Math.max(names.size, info.sourceCount)
            : names.size;

    if (count > 1) {
        return { label: 'Sources', value: `${count} sources` };
    }

    const name = firstCreditName(info);

    return name ? { label: 'Source', value: name } : null;
};

export const sourceLine = (info: CardInfo): SourceCredit | null => {
    const described = describedCredit(info.description);
    const listed = creditedSources(info).map((source) => source.name);
    const fallback = described ? null : (info.sourceName ?? labelSources(info.label));
    const [first = fallback, ...rest] = [...new Set(listed)];

    if (first === null) {
        return described?.computed ? { lead: 'Source: DFO calculation', first, more: 0 } : null;
    }

    return { lead: rest.length > 0 ? 'Sources:' : 'Source:', first, more: rest.length };
};

/**
 * The converted widget keeps the card's revision, frame, values, source and info, so Download Data
 * and More Info work in either view.
 */

type Carried = Pick<TableWidget, 'ref' | 'frame' | 'data' | 'source' | 'info'>;

const carried = (widget: ChartWidget | TableWidget): Carried => ({
    ref: widget.ref,
    frame: widget.frame,
    data: widget.data,
    source: widget.source,
    info: widget.info,
});

export const chartUnit = ({ unit, info }: Pick<ChartWidget, 'unit' | 'info'>): string | null =>
    unit ?? info?.unit ?? null;

export const tableFromChart = (widget: ChartWidget): TableWidget => {
    const unit = chartUnit(widget);

    if (widget.categories.length === 1 && widget.series.length > 1) {
        return {
            kind: 'table',
            id: widget.id,
            title: widget.title,
            columns: ['', widget.categories[0]!],
            namesColumn: 0,
            series: true,
            rows: widget.series.map((series) => [
                series.label,
                series.values[0] != null ? figureCell(series.values[0]!, unit) : '—',
            ]),
            ...carried(widget),
        };
    }

    return {
        kind: 'table',
        id: widget.id,
        title: widget.title,
        columns: ['', ...widget.series.map((series) => series.label)],
        series: true,
        rows: widget.categories.map((category, index) => [
            category,
            ...widget.series.map((series) => {
                const value = series.values[index];

                return value != null ? figureCell(value, unit) : '—';
            }),
        ]),
        ...carried(widget),
    };
};

const VALUE_KEYS = new Set(['value', 'unit']);

const cellText = (cell: CardData['rows'][number][number]): string =>
    cell == null ? '' : String(cell);

const varies = (data: CardData, index: number): boolean =>
    new Set(data.rows.map((row) => cellText(row[index]))).size > 1;

const constantOf = (data: CardData, index: number): string | undefined =>
    varies(data, index) ? undefined : cellText(data.rows[0]?.[index]) || undefined;

/**
 * Null when the data has no value column, nothing varies to label the bars with, the unit varies,
 * or two rows share a series and category.
 */
export const chartFromTable = (widget: TableWidget): ChartWidget | null => {
    const { data } = widget;
    const keys = data?.columns.map(({ key }) => key) ?? [];
    const valueAt = keys.indexOf('value');

    const unitAt = keys.indexOf('unit');

    if (!data?.rows.length || valueAt < 0 || (unitAt >= 0 && varies(data, unitAt))) {
        return null;
    }

    const varying = keys.flatMap((key, index) =>
        !VALUE_KEYS.has(key) && varies(data, index) ? [index] : [],
    );
    const periodAt = keys.indexOf('period');
    const categoryAt = varying.includes(periodAt) ? periodAt : varying[0];

    if (categoryAt === undefined) {
        return null;
    }

    const seriesAt = varying.filter((index) => index !== categoryAt);
    const seriesOf = (row: CardData['rows'][number]): string =>
        seriesAt.map((index) => cellText(row[index])).join(' · ');
    const categories = [...new Set(data.rows.map((row) => cellText(row[categoryAt])))];
    const labels = [...new Set(data.rows.map(seriesOf))];
    const values = new Map<string, number | null>();

    for (const row of data.rows) {
        const key = JSON.stringify([seriesOf(row), cellText(row[categoryAt])]);
        const value = row[valueAt];

        if (values.has(key)) {
            return null;
        }

        values.set(key, typeof value === 'number' ? value : null);
    }

    // Named after the constant `series` column, so it reads as the indicator, and otherwise after
    // the value column.
    const seriesKeyAt = keys.indexOf('series');
    const loneLabel =
        (seriesKeyAt >= 0 && constantOf(data, seriesKeyAt)) || data.columns[valueAt]!.label;

    return {
        kind: 'chart',
        id: widget.id,
        chartType: 'bar',
        title: widget.title,
        unit: unitAt >= 0 ? constantOf(data, unitAt) : undefined,
        categories: categories.map(shortLabel),
        series: labels.map((label) => ({
            label: seriesAt.length ? label : shortLabel(loneLabel),
            values: categories.map(
                (category) => values.get(JSON.stringify([label, category])) ?? null,
            ),
        })),
        ...carried(widget),
    };
};

/** For a card whose figures stay: one an account takes over, or one stored whole in a share. */
export const withoutExpiry = <TWidget extends Widget>(widget: TWidget): TWidget =>
    widget.kind !== 'text' && widget.info?.warnings
        ? {
              ...widget,
              info: {
                  ...widget.info,
                  warnings: warningsOf(widget.info.warnings).filter(
                      ({ code }) => code !== 'not_kept',
                  ),
              },
          }
        : widget;
