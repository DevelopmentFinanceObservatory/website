/**
 * Studio-v1 components to canvas widgets. A card draws the component the frame's `payload`
 * resolves. A payload without one (the `stored_intent` shape, a scatter chart) falls back to a
 * sketch from the fact summary: each series' `first` and `last` over `window`.
 */

import type {
    CardData,
    CardInfo,
    CardRef,
    CardSource,
    CardValues,
    ChartWidget,
    KeyNumberWidget,
    TableWidget,
    TextWidget,
    Widget,
} from '../chat/widgets';
import { comparison } from './comparison.ts';
import {
    asUnit,
    describedBy,
    frameDescription,
    payloadChart,
    payloadFrameRef,
    payloadNoteText,
    payloadProvenance,
    payloadStat,
    payloadTable,
    payloadTitle,
    type DescriptionRead,
    type PayloadChart,
    type PayloadProvenance,
    type PayloadStat,
    type PayloadTable,
    type PayloadUnit,
    type StructuredUnit,
} from './payload.ts';
import { COMPONENT_ID } from '../components/paths.ts';
import { warningsOf } from '../search/v2/warnings.ts';
import type { Description } from './description.ts';
import { gapsOf, isInputSource, licenceWords } from './descriptionBlocks.ts';
import { formatPeriod } from './period.ts';
import {
    figureCell,
    faceText,
    statFace,
    unitDescription,
    unitWords,
    type StatValue,
} from './statFace.ts';
import type {
    ComponentCreated,
    ComponentRevised,
    CreatedFrom,
    FactSummary,
    PlanStepLink,
} from './wire';
import { cardChangesOf } from './studioClient.ts';
import { readHeld } from './wire.ts';

const structuredUnitText = (unit: StructuredUnit): string => {
    const amount = [
        unit.currency,
        unit.magnitude && unit.magnitude !== 'units' ? unit.magnitude : null,
    ].filter(Boolean);
    const prices = [unit.prices, unit.base_year].filter((part) => part != null).join(' ');
    const basis = [prices, unit.deflation_basis && `${unit.deflation_basis} prices`]
        .filter(Boolean)
        .join(', ');

    return [amount.join(' '), basis && `(${basis})`].filter(Boolean).join(' ');
};

const payloadUnitText = (unit: PayloadUnit | undefined): string | undefined => {
    if (unit === undefined || typeof unit === 'string') {
        return unit;
    }

    if ('numerator' in unit) {
        return unitDescription(unit) ?? undefined;
    }

    return structuredUnitText(unit) || undefined;
};

const titleOf = (payload: Record<string, unknown>, facts: FactSummary): string =>
    payloadTitle(payload) ?? facts.series[0]?.label ?? facts.attribution.label;

const periodsOf = (facts: FactSummary): string[] => {
    if (facts.window) {
        const { start, end } = facts.window;

        return start === end ? [start] : [start, end];
    }

    const change = facts.series[0]?.change;

    if (change) {
        return change.from_period === change.to_period
            ? [change.from_period]
            : [change.from_period, change.to_period];
    }

    return [];
};

type SeriesEntry = ChartWidget['series'][number];

const seriesValues = (facts: FactSummary, periods: string[]): SeriesEntry[] =>
    facts.series.map((series) => ({
        label: series.label,
        values:
            periods.length === 1
                ? [series.last ?? series.first ?? null]
                : [series.first ?? null, series.last ?? null],
    }));

const UNIT_COLUMN = { key: 'unit', label: 'Unit' };

const SERIES_COLUMNS: CardData['columns'] = [
    { key: 'series', label: 'Series' },
    { key: 'period', label: 'Period' },
    { key: 'value', label: 'Value' },
    UNIT_COLUMN,
];

type ValueRow = CardData['rows'][number];

/** A method of an object, so a test can count the tables made (`mock.method`). */
export const valuesTable = {
    of: ({ columns, rows }: CardValues): CardData => ({ columns, rows: Array.from(rows) }),
};

const valuesOf = (columns: CardData['columns'], rows: () => Iterator<ValueRow>): CardValues => ({
    columns,
    rows: { [Symbol.iterator]: rows },
});

// A bar chart with one shared period shows each series once.
function* chartRows(chart: PayloadChart): Generator<ValueRow> {
    for (const series of chart.series) {
        for (const point of series.points) {
            if (
                point.value != null &&
                (!chart.entityPeriod || point.period === chart.entityPeriod)
            ) {
                yield [
                    series.label,
                    point.period,
                    point.value,
                    payloadUnitText(series.unit) ?? null,
                ];
            }
        }
    }
}

const chartValues = (chart: PayloadChart): CardValues =>
    valuesOf(SERIES_COLUMNS, () => chartRows(chart));

function* tableRows(table: PayloadTable): Generator<ValueRow> {
    for (const row of table.rows) {
        yield [
            ...table.columns.map(({ key }) => {
                if (key === 'period') {
                    return row.period;
                }

                if (key === 'value') {
                    return row.value;
                }

                return row.dimensions[key] ?? null;
            }),
            payloadUnitText(row.unit) ?? null,
        ];
    }
}

const tableValues = (table: PayloadTable): CardValues =>
    valuesOf([...table.columns, UNIT_COLUMN], () => tableRows(table));

const statValues = (stat: PayloadStat): CardValues =>
    valuesOf(SERIES_COLUMNS, function* () {
        yield [stat.label, stat.period, stat.value, payloadUnitText(stat.unit) ?? null];
    });

const chartData = (chart: PayloadChart): CardData => valuesTable.of(chartValues(chart));

const tableData = (table: PayloadTable): CardData => valuesTable.of(tableValues(table));

const statData = (stat: PayloadStat): CardData => valuesTable.of(statValues(stat));

const sketchData = (facts: FactSummary): CardData => {
    const periods = periodsOf(facts);
    const unit = payloadUnitText(asUnit(facts.unit)) ?? null;

    return {
        columns: SERIES_COLUMNS,
        rows: seriesValues(facts, periods).flatMap((series) =>
            series.values.flatMap((value, index) =>
                value != null ? [[series.label, periods[index] ?? null, value, unit]] : [],
            ),
        ),
    };
};

type Plot = Pick<ChartWidget, 'categories' | 'series'>;

// `periods` are the platform's strings, which `categories` may show formatted.
type PeriodPlot = Plot & { periods: string[] };

const sketchPlot = (facts: FactSummary): PeriodPlot | null => {
    const periods = periodsOf(facts);

    return periods.length
        ? { categories: periods, series: seriesValues(facts, periods), periods }
        : null;
};

const payloadPlot = (chart: PayloadChart): PeriodPlot => {
    const { entityPeriod } = chart;

    if (entityPeriod) {
        return {
            periods: [entityPeriod],
            categories: chart.series.map((series) => series.label),
            series: [
                {
                    label: formatPeriod(entityPeriod),
                    values: chart.series.map(
                        (series) =>
                            series.points.find((point) => point.period === entityPeriod)?.value ??
                            null,
                    ),
                },
            ],
        };
    }

    // Periods are ISO dates of one grain, so they sort as strings.
    const categories = [
        ...new Set(chart.series.flatMap((series) => series.points.map((point) => point.period))),
    ].sort();

    return {
        periods: categories,
        categories: categories.map(formatPeriod),
        series: chart.series.map((series) => {
            const byPeriod = new Map(series.points.map((point) => [point.period, point.value]));

            return {
                label: series.label,
                values: categories.map((period) => byPeriod.get(period) ?? null),
            };
        }),
    };
};

type Cells = Pick<TableWidget, 'columns' | 'rows' | 'namesColumn' | 'series'>;

const sketchCells = (facts: FactSummary): Cells | null => {
    const plot = sketchPlot(facts);
    const unit = asUnit(facts.unit);

    if (!plot) {
        return null;
    }

    return {
        columns: ['Period', ...plot.series.map((entry) => entry.label)],
        series: true,
        rows: plot.categories.map((period, index) => [
            period,
            ...plot.series.map((entry) => {
                const value = entry.values[index];

                return value != null ? figureCell(value, unit) : '—';
            }),
        ]),
    };
};

const STATUS_LABELS: Record<string, string> = {
    missing: 'Missing',
    suppressed: 'Suppressed',
    not_applicable: 'Not applicable',
};

// A Unit column joins before Value when the rows mix units. A status row names its status in the
// Value cell. The `stat_var` dimension is the column of variable names.
const payloadCells = (table: PayloadTable): Cells => {
    const units = table.rows.map((row) => payloadUnitText(row.unit));
    const columns =
        new Set(units).size > 1
            ? table.columns.flatMap((column) =>
                  column.key === 'value' ? [UNIT_COLUMN, column] : [column],
              )
            : table.columns;

    const namesColumn = columns.findIndex(({ key }) => key === 'stat_var');

    return {
        columns: columns.map((column) => column.label),
        ...(namesColumn >= 0 ? { namesColumn } : {}),
        rows: table.rows.map((row, index) =>
            columns.map((column) => {
                const { key } = column;

                if (key === 'period') {
                    return formatPeriod(row.period);
                }

                if (key === 'value') {
                    if (row.value != null) {
                        return figureCell(row.value, row.unit);
                    }

                    return row.status ? (STATUS_LABELS[row.status] ?? row.status) : '—';
                }

                if (column === UNIT_COLUMN) {
                    return units[index] ?? '—';
                }

                return row.dimensions[key] ?? '—';
            }),
        ),
    };
};

type StatFields = Pick<KeyNumberWidget, 'value' | 'unit' | 'period' | 'change' | 'stat'>;

// `period` and `change` are cleared so a redrawn card saved before `stat` keeps none of its old
// text.
const statFields = (stat: StatValue): StatFields => ({
    stat,
    value: faceText(statFace(stat)),
    unit: unitWords(stat.unit, stat.value) ?? undefined,
    period: undefined,
    change: undefined,
});

const payloadStatFields = ({ value, period, unit, change }: PayloadStat): StatFields =>
    statFields({ value, period, unit, change });

const sketchStatFields = (facts: FactSummary): StatFields => {
    const series = facts.series[0];
    const value = series?.last ?? series?.first ?? null;

    return value != null ? statFields({ value, unit: asUnit(facts.unit) }) : { value: '—' };
};

const refOf = (frame: CardRef): CardRef => ({
    component_id: frame.component_id,
    revision: frame.revision,
});

const statWidget = (frame: ComponentCreated): KeyNumberWidget => {
    const stat = payloadStat(frame.payload);

    return {
        kind: 'key_number',
        id: frame.component_id,
        label: titleOf(frame.payload, frame.fact_summary),
        ...(stat ? payloadStatFields(stat) : sketchStatFields(frame.fact_summary)),
        ref: refOf(frame),
        data: stat ? statData(stat) : sketchData(frame.fact_summary),
        source: frame.fact_summary.attribution.label,
    };
};

const chartWidget = (frame: ComponentCreated): ChartWidget | null => {
    const facts = frame.fact_summary;
    const chart = payloadChart(frame.payload);
    const plot = chart ? payloadPlot(chart) : sketchPlot(facts);

    if (!plot) {
        return null;
    }

    const { periods, ...drawn } = plot;

    return comparison(
        {
            kind: 'chart',
            id: frame.component_id,
            chartType: frame.type === 'bar_chart' ? 'bar' : 'line',
            title: titleOf(frame.payload, facts),
            unit: payloadUnitText(asUnit(facts.unit)),
            ...drawn,
            ...(chart?.ordinal && { ordinal: true }),
            ...(chart?.valueAxis && { valueAxis: chart.valueAxis }),
            ref: refOf(frame),
            data: chart ? chartData(chart) : sketchData(facts),
            source: facts.attribution.label,
        },
        periods,
        drawn.series,
        chart?.entityPeriod,
    );
};

const tableWidget = (frame: ComponentCreated): TableWidget | null => {
    const facts = frame.fact_summary;
    const table = payloadTable(frame.payload);
    const cells = table ? payloadCells(table) : sketchCells(facts);

    return cells
        ? {
              kind: 'table',
              id: frame.component_id,
              title: titleOf(frame.payload, facts),
              ...cells,
              ref: refOf(frame),
              data: table ? tableData(table) : sketchData(facts),
              source: facts.attribution.label,
          }
        : null;
};

const noteWidget = (frame: ComponentCreated): TextWidget => ({
    kind: 'text',
    id: frame.component_id,
    title: titleOf(frame.payload, frame.fact_summary),
    body: payloadNoteText(frame.payload) ?? '',
});

// The platform says so in words when it has no licence.
const licenceOf = (licence: string | null | undefined): string | null =>
    licence && !/not stated|^unknown$/i.test(licence.trim()) ? licence : null;

/** The resolved payload's provenance, the one a revised card reads, when every source in it names
 *  its graph dcid in `ref`; otherwise the frame's, whose source ids are the dcids. Freshness the
 *  chosen one leaves null falls back to the frame's, field by field. */
const provenanceOf = (frame: ComponentCreated): PayloadProvenance => {
    const { citation, sources, freshness } = frame.provenance;
    const own: PayloadProvenance = {
        citation: citation || null,
        sources,
        dataThrough: freshness?.data_through ?? null,
        lastRefreshed: freshness?.last_refreshed ?? null,
        held: readHeld(freshness?.held),
        leftOut: [],
        leftOutCodes: [],
    };
    const platform = payloadProvenance(frame.payload);
    const chosen =
        platform?.sources.length && platform.sources.every((source) => source.ref) ? platform : own;

    return {
        ...chosen,
        dataThrough: chosen.dataThrough ?? own.dataThrough,
        lastRefreshed: chosen.lastRefreshed ?? own.lastRefreshed,
        held: platform ? platform.held : own.held,
        leftOut: platform?.leftOut ?? [],
        leftOutCodes: platform?.leftOutCodes ?? [],
    };
};

// A described card's provenance holds lineage only: its sources, freshness, warnings and citation
// are in the description.
const LINEAGE_ONLY: PayloadProvenance = {
    citation: null,
    sources: [],
    dataThrough: null,
    lastRefreshed: null,
    held: [],
    leftOut: [],
    leftOutCodes: [],
};

// "OECD CRS — OECD (CC BY 4.0)".
const sourceCardLine = (name: string, publisher: string | null, licence: string | null): string =>
    `${name}${publisher ? ` — ${publisher}` : ''} (${licence ?? 'licence not stated'})`;

const describedSourceLines = (description: Description): string[] => {
    const gaps = gapsOf(description);

    return description.sources.map((source, index) =>
        sourceCardLine(
            source.label,
            source.publisher ?? null,
            licenceWords(description, index, gaps),
        ),
    );
};

const sourceWidget = (
    frame: ComponentCreated,
    description: Description | undefined,
): TextWidget => {
    const lines = description
        ? describedSourceLines(description)
        : provenanceOf(frame).sources.map((source) =>
              sourceCardLine(source.name, source.publisher ?? null, licenceOf(source.licence)),
          );

    return {
        kind: 'text',
        id: frame.component_id,
        title: titleOf(frame.payload, frame.fact_summary),
        body: lines.join('\n'),
    };
};

const infoUnit = (facts: FactSummary): string | null => unitDescription(asUnit(facts.unit));

// A computed version's inputs are what it read, no credit, and stay out.
const describedSources = (description: Description): CardSource[] =>
    description.sources
        .filter((source) => !isInputSource(source))
        .map((source) => ({
            id: source.ref,
            name: source.label,
            licence: source.licence ?? null,
            url: null,
            retrieved: null,
        }));

const PERIOD_GRAINS: ReadonlySet<unknown> = new Set(['year', 'month', 'day']);

/** A member outside its form is left out, and the window's two ends are only kept together. */
const periodInfoOf = (facts: FactSummary): CardPeriodInfo => {
    const {
        period_mode: mode,
        period_start: start,
        period_end: end,
        latest_periods: count,
        period_grain: grain,
    } = facts;

    return {
        ...((mode === 'fixed' || mode === 'rolling') && { periodMode: mode }),
        ...(typeof start === 'string' &&
            typeof end === 'string' && { periodStart: start, periodEnd: end }),
        ...(typeof count === 'number' &&
            Number.isInteger(count) &&
            count >= 1 && { latestPeriods: count }),
        ...(grain !== undefined && PERIOD_GRAINS.has(grain) && { periodGrain: grain }),
    };
};

type CardPeriodInfo = Pick<
    CardInfo,
    'periodMode' | 'periodStart' | 'periodEnd' | 'latestPeriods' | 'periodGrain'
>;

const PERIOD_INFO_KEYS = [
    'periodMode',
    'periodStart',
    'periodEnd',
    'latestPeriods',
    'periodGrain',
] as const satisfies readonly (keyof CardPeriodInfo)[];

const withoutPeriod = (info: CardInfo): CardInfo => {
    const kept = { ...info };

    for (const key of PERIOD_INFO_KEYS) {
        delete kept[key];
    }

    return kept;
};

/** The sources come from the description on a described card. A legacy card takes them from
 *  provenance, and the panel fetches the graph's name for each later, by the source's dcid: its
 *  `ref` where it has one, else its id. */
const infoOf = (
    facts: FactSummary,
    provenance: PayloadProvenance,
    description: Description | undefined,
): CardInfo => {
    const sources: CardSource[] = description
        ? describedSources(description)
        : provenance.sources.map((source) => ({
              id: source.ref ?? source.id,
              name: source.name,
              licence: licenceOf(source.licence),
              url: source.url || null,
              retrieved: source.retrieved ?? null,
          }));
    const first = sources[0];

    return {
        label: facts.attribution.label,
        sourceId: sources.find((source) => source.id !== null)?.id ?? null,
        sourceName: first?.name ?? null,
        sourceCount: facts.attribution.source_count,
        indicatorCount: facts.attribution.indicator_count,
        years: facts.window ?? null,
        ...periodInfoOf(facts),
        unit: infoUnit(facts),
        licence: first?.licence ?? null,
        dataThrough: provenance.dataThrough,
        lastRefreshed: provenance.lastRefreshed,
        ...(provenance.held.length > 0 ? { held: provenance.held } : {}),
        citation: provenance.citation,
        sources,
        ...(provenance.leftOut.length > 0 ? { leftOut: provenance.leftOut } : {}),
        ...(provenance.leftOutCodes.length > 0 ? { leftOutCodes: provenance.leftOutCodes } : {}),
        ...(description ? { description } : {}),
    };
};

const withWarnings = (info: CardInfo, warnings: unknown): CardInfo => {
    const stated = warningsOf(warnings);
    const next = { ...info };

    delete next.warnings;

    return stated.length > 0 ? { ...next, warnings: stated } : next;
};

const componentWidget = (
    frame: ComponentCreated,
    description: Description | undefined,
): Widget | null => {
    switch (frame.type) {
        case 'stat_card':
            return statWidget(frame);
        case 'line_chart':
        case 'bar_chart':
        case 'scatter_chart':
            return chartWidget(frame);
        case 'table':
            return tableWidget(frame);
        case 'note_user':
        case 'note_narration':
            return noteWidget(frame);
        case 'source_card':
            return sourceWidget(frame, description);
        default:
            return null;
    }
};

export const planStepOf = (
    from: Pick<CreatedFrom, 'plan_version_id' | 'plan_step_id'> | null | undefined,
): PlanStepLink | null => {
    const version: unknown = from?.plan_version_id;
    const step: unknown = from?.plan_step_id;

    return typeof version === 'string' && version && typeof step === 'string' && step
        ? { plan_version_id: version, plan_step_id: step }
        : null;
};

export const widgetFromComponent = (frame: ComponentCreated): Widget | null => {
    const description = describedBy(frameDescription(frame));
    const widget = componentWidget(frame, description);
    const planStep = planStepOf(frame.created_from);
    const cardChanges = cardChangesOf(frame.card_changes);

    if (!widget || widget.kind === 'text') {
        // A note has no data, so it gets no info panel.
        return widget;
    }

    return {
        ...widget,
        frame: payloadFrameRef(frame.payload) ?? frame.provenance.inputs[0],
        info: withWarnings(
            infoOf(frame.fact_summary, provenanceOf(frame), description),
            frame.warnings,
        ),
        ...(frame.unit_change && { unitChange: frame.unit_change }),
        ...(cardChanges && { cardChanges }),
        ...(planStep && { planStep }),
    };
};

const redraw = (widget: Widget, payload: Record<string, unknown>): Widget | undefined => {
    switch (widget.kind) {
        case 'key_number': {
            const stat = payloadStat(payload);

            return stat && { ...widget, ...payloadStatFields(stat), data: statData(stat) };
        }
        case 'chart': {
            const chart = payloadChart(payload);

            if (!chart) {
                return undefined;
            }

            const { periods, ...drawn } = payloadPlot(chart);
            const held = { ...widget };

            // The payload alone says whether its values are ranks, and how its axis is fixed.
            delete held.ordinal;
            delete held.valueAxis;

            return comparison(
                {
                    ...held,
                    ...drawn,
                    ...(chart.ordinal && { ordinal: true }),
                    ...(chart.valueAxis && { valueAxis: chart.valueAxis }),
                    data: chartData(chart),
                },
                periods,
                drawn.series,
                chart.entityPeriod,
            );
        }
        case 'table': {
            const table = payloadTable(payload);
            const held = { ...widget };

            // The previous revision's `namesColumn` would shorten the new table's places as if they
            // were variable names, and a sketch's `series` would transpose the payload's dimension
            // columns and pad its years as values.
            delete held.namesColumn;
            delete held.series;

            return table && { ...held, ...payloadCells(table), data: tableData(table) };
        }
        case 'text': {
            const body = payloadNoteText(payload);

            return body !== undefined ? { ...widget, body } : undefined;
        }
    }
};

const payloadValues = (
    kind: Widget['kind'],
    payload: Record<string, unknown>,
): CardValues | undefined => {
    switch (kind) {
        case 'key_number': {
            const stat = payloadStat(payload);

            return stat && statValues(stat);
        }
        case 'chart': {
            const chart = payloadChart(payload);

            return chart && chartValues(chart);
        }
        case 'table': {
            const table = payloadTable(payload);

            return table && tableValues(table);
        }
        case 'text':
            return undefined;
    }
};

// A v2 frame states all it knows of its revision, so a `comp_` card keeps nothing of the last one.
// A frame that names no warnings clears those the card had.
const revisedInfo = (
    info: CardInfo | undefined,
    frame: ComponentRevised,
    read: DescriptionRead | undefined,
): CardInfo | undefined => {
    const payload = frame.payload ?? {};
    const provenance = payloadProvenance(payload);
    const revised =
        provenance || read || COMPONENT_ID.test(frame.component_id)
            ? infoOf(frame.fact_summary, provenance ?? LINEAGE_ONLY, describedBy(read))
            : info && {
                  ...withoutPeriod(info),
                  ...periodInfoOf(frame.fact_summary),
                  unit: infoUnit(frame.fact_summary),
              };

    return revised && withWarnings(revised, frame.warnings);
};

/** As `reviseWidget`, for a reader that needs no drawing and no values table. */
export const revisedValues = (
    widget: Widget,
    frame: ComponentRevised,
    read: DescriptionRead | undefined = frameDescription(frame),
): { info: CardInfo | undefined; values: CardValues } | null => {
    const values = frame.payload && payloadValues(widget.kind, frame.payload);

    if (values) {
        return { info: revisedInfo(widget.info, frame, read), values };
    }

    return widget.kind !== 'text' && widget.data
        ? { info: widget.info, values: widget.data }
        : null;
};

const retitle = (widget: Widget, title: string): Widget =>
    widget.kind === 'key_number' ? { ...widget, label: title } : { ...widget, title };

/**
 * Applies a `component.revised` frame. Only a payload replaces what the card shows: a frame without
 * one leaves the card as it is, and useChat then reads the revision by id and applies its payload
 * here. `read` is the payload's description when the caller has already read it.
 *
 * A refused description counts as one, so More Info falls back to the legacy panel over the new
 * data and drops the previous revision's description.
 */
export const reviseWidget = (
    widget: Widget,
    frame: ComponentRevised,
    read: DescriptionRead | undefined = frameDescription(frame),
): Widget => {
    const { payload } = frame;

    if (!payload) {
        return widget;
    }

    const title = payloadTitle(payload);
    const titled = title ? retitle(widget, title) : widget;
    const redrawn = redraw(titled, payload);

    if (!redrawn || redrawn.kind === 'text') {
        return redrawn ?? titled;
    }

    const drawnFrom = payloadFrameRef(payload) ?? redrawn.frame;

    // `component.revised` has no unit offer. The created card's offer stays while the redrawn frame
    // reads the spec the offer describes, and goes when it reads another.
    if (redrawn.unitChange && drawnFrom?.spec_id !== redrawn.unitChange.spec_id) {
        delete redrawn.unitChange;
    }

    // `null` removes the years and places offer. Without the member the offer stays by the unit
    // offer's rule.
    const cardChanges =
        frame.card_changes === undefined ? undefined : cardChangesOf(frame.card_changes);

    if (cardChanges) {
        redrawn.cardChanges = cardChanges;
    } else if (
        cardChanges === null ||
        (redrawn.cardChanges && drawnFrom?.spec_id !== redrawn.cardChanges.spec_id)
    ) {
        delete redrawn.cardChanges;
    }

    const info = revisedInfo(redrawn.info, frame, read);

    return {
        ...redrawn,
        ...(redrawn.kind === 'chart'
            ? { unit: payloadUnitText(asUnit(frame.fact_summary.unit)) }
            : {}),
        ref: refOf(frame),
        frame: drawnFrom,
        source: frame.fact_summary.attribution.label,
        ...(info && { info }),
    };
};
