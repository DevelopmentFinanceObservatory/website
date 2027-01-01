/**
 * Readers of a component frame's `payload`: the platform's resolved revision envelope (`component`
 * and `provenance`), else the `{stored_intent, fact_summary}` shape an older harness sends.
 */

import { asRecord } from '../asRecord.ts';
import type { ValueAxis } from '../chat/widgets.ts';
import { readDescription, type Description } from './description.ts';
import { readHeld, type HeldPeriod, type Source, type SpecRef } from './wire.ts';

type UnknownRecord = Record<string, unknown>;

const nonBlank = (value: unknown): string | undefined =>
    typeof value === 'string' && value.trim() ? value : undefined;

const asSpecRef = (value: unknown): SpecRef | undefined => {
    const record = asRecord(value);
    const specId = nonBlank(record?.['spec_id']);
    const contentVersion = nonBlank(record?.['content_version']);

    return specId && contentVersion
        ? { spec_id: specId, content_version: contentVersion }
        : undefined;
};

export const payloadFrameRef = (payload: UnknownRecord | null | undefined): SpecRef | undefined => {
    const inputs = asRecord(payload?.['provenance'])?.['inputs'];
    const envelopeRef = asSpecRef(Array.isArray(inputs) ? inputs[0] : undefined);

    return envelopeRef ?? asSpecRef(asRecord(payload?.['stored_intent'])?.['frame_ref']);
};

export const payloadTitle = (payload: UnknownRecord | null | undefined): string | undefined => {
    const component = asRecord(payload?.['component']);
    const envelopeTitle = nonBlank(asRecord(component?.['title'])?.['text']);

    return envelopeTitle ?? nonBlank(asRecord(payload?.['stored_intent'])?.['title']);
};

export const payloadNoteText = (payload: UnknownRecord | null | undefined): string | undefined => {
    const component = asRecord(payload?.['component']);
    const envelopeText = component?.['text'];

    if (typeof envelopeText === 'string' && envelopeText) {
        return envelopeText;
    }

    const intentText = asRecord(payload?.['stored_intent'])?.['text'];

    if (typeof intentText === 'string' && intentText) {
        return intentText;
    }

    const topText = payload?.['text'];

    return typeof topText === 'string' && topText ? topText : undefined;
};

/** `deflation_basis` is whose prices deflated a constant-price amount (`donor`, `recipient` or
 *  `national`), where the conversion names it. */
export type StructuredUnit = {
    currency: string | null;
    magnitude: string | null;
    prices: string | null;
    base_year: number | null;
    deflation_basis?: string;
};

export type CountedStatVar = { stat_var: string; label: string };

export type UnitPart = string | StructuredUnit | CountedStatVar;

export type PayloadUnit = string | StructuredUnit | { numerator: UnitPart; denominator: UnitPart };

const asStructuredUnit = (record: UnknownRecord): StructuredUnit => {
    const baseYear = record['base_year'];
    const deflationBasis = nonBlank(record['deflation_basis']);

    return {
        currency: nonBlank(record['currency']) ?? null,
        magnitude: nonBlank(record['magnitude']) ?? null,
        prices: nonBlank(record['prices']) ?? null,
        base_year: typeof baseYear === 'number' ? baseYear : null,
        ...(deflationBasis ? { deflation_basis: deflationBasis } : {}),
    };
};

const asUnitPart = (value: unknown): UnitPart | undefined => {
    if (typeof value === 'string') {
        return nonBlank(value);
    }

    const record = asRecord(value);

    if (!record) {
        return undefined;
    }

    if ('stat_var' in record) {
        const statVar = nonBlank(record['stat_var']);
        const label = nonBlank(record['label']);

        return statVar && label ? { stat_var: statVar, label } : undefined;
    }

    return 'numerator' in record || 'denominator' in record ? undefined : asStructuredUnit(record);
};

export const asUnit = (value: unknown): PayloadUnit | undefined => {
    if (typeof value === 'string') {
        return nonBlank(value);
    }

    const record = asRecord(value);

    if (!record) {
        return undefined;
    }

    if ('numerator' in record || 'denominator' in record) {
        const numerator = asUnitPart(record['numerator']);
        const denominator = asUnitPart(record['denominator']);

        return numerator && denominator ? { numerator, denominator } : undefined;
    }

    return asStructuredUnit(record);
};

export type PayloadPoint = { period: string; value: number | null; status?: string };

export type PayloadSeries = { label: string; unit?: PayloadUnit; points: PayloadPoint[] };

/** `entityPeriod` is set on a bar chart with one bar per series, every bar at that period.
 *  `ordinal` is the payload's word that the values are ranks. */
export type PayloadChart = {
    series: PayloadSeries[];
    entityPeriod?: string;
    ordinal?: true;
    valueAxis?: ValueAxis;
};

export type PayloadTableRow = {
    dimensions: Record<string, string>;
    period: string;
    value: number | null;
    status?: string;
    unit?: PayloadUnit;
};

export type PayloadTable = { columns: { key: string; label: string }[]; rows: PayloadTableRow[] };

const asPoint = (value: unknown): PayloadPoint | undefined => {
    const record = asRecord(value);
    const period = nonBlank(record?.['period']);
    const raw = record?.['value'];

    if (!period) {
        return undefined;
    }

    if (typeof raw === 'number') {
        return { period, value: raw };
    }

    const status = nonBlank(record?.['status']);

    return status ? { period, value: null, status } : { period, value: null };
};

const asSeries = (value: unknown): PayloadSeries | undefined => {
    const record = asRecord(value);
    const label = nonBlank(record?.['label']);
    const points = record?.['points'];

    if (!label || !Array.isArray(points)) {
        return undefined;
    }

    const unit = asUnit(record?.['unit']);

    return {
        label,
        ...(unit !== undefined ? { unit } : {}),
        points: points.map(asPoint).filter((point) => point !== undefined),
    };
};

const envelopeComponent = (payload: UnknownRecord | null | undefined, types: string[]) => {
    const component = asRecord(payload?.['component']);

    return typeof component?.['type'] === 'string' && types.includes(component['type'])
        ? component
        : undefined;
};

const asValueAxis = (component: UnknownRecord): ValueAxis | undefined => {
    const stated = asRecord(component['y_axis'] ?? component['value_axis']);
    const { min, max } = asRecord(stated?.['range']) ?? {};
    const axis: ValueAxis = {
        ...(stated?.['scale'] === 'log' && { log: true }),
        ...(typeof min === 'number' && { min }),
        ...(typeof max === 'number' && { max }),
    };

    return Object.keys(axis).length > 0 ? axis : undefined;
};

export const payloadChart = (
    payload: UnknownRecord | null | undefined,
): PayloadChart | undefined => {
    const component = envelopeComponent(payload, ['line_chart', 'bar_chart']);
    const rawSeries = component?.['series'];

    if (!component || !Array.isArray(rawSeries)) {
        return undefined;
    }

    const series = rawSeries.map(asSeries).filter((one) => one !== undefined);

    if (series.length === 0) {
        return undefined;
    }

    const valueAxis = asValueAxis(component);
    const axis = asRecord(component['category_axis']);
    const entityPeriod = axis?.['mode'] === 'entity' ? nonBlank(axis['period']) : undefined;

    return {
        series,
        ...(entityPeriod ? { entityPeriod } : {}),
        ...(payload?.['ordinal'] === true ? { ordinal: true } : {}),
        ...(valueAxis && { valueAxis }),
    };
};

export const payloadTable = (
    payload: UnknownRecord | null | undefined,
): PayloadTable | undefined => {
    const component = envelopeComponent(payload, ['table']);
    const rawColumns = component?.['columns'];
    const rawRows = component?.['rows'];

    if (!Array.isArray(rawColumns) || !Array.isArray(rawRows)) {
        return undefined;
    }

    const columns = rawColumns.flatMap((column) => {
        const record = asRecord(column);
        const key = nonBlank(record?.['key']);
        const label = nonBlank(record?.['label']);

        return key && label ? [{ key, label }] : [];
    });
    const rows = rawRows.flatMap((row) => {
        const record = asRecord(row);
        const point = asPoint(row);
        const dimensions = asRecord(record?.['dimensions']) ?? {};

        if (!point) {
            return [];
        }

        return [
            {
                dimensions: Object.fromEntries(
                    Object.entries(dimensions).filter(
                        (entry): entry is [string, string] => typeof entry[1] === 'string',
                    ),
                ),
                ...point,
                unit: asUnit(record?.['unit']),
            },
        ];
    });

    return columns.length && rows.length ? { columns, rows } : undefined;
};

export type PayloadChange = { derivation: string; basis: [string, string]; value: number };

export type PayloadStat = {
    value: number;
    label: string;
    period: string;
    unit?: PayloadUnit;
    change?: PayloadChange;
};

const asChange = (value: unknown): PayloadChange | undefined => {
    const record = asRecord(value);
    const basis = record?.['basis'];
    const from = Array.isArray(basis) ? nonBlank(basis[0]) : undefined;
    const to = Array.isArray(basis) ? nonBlank(basis[1]) : undefined;
    const derivation = nonBlank(record?.['derivation']);
    const amount = record?.['value'];

    return derivation && from && to && typeof amount === 'number'
        ? { derivation, basis: [from, to], value: amount }
        : undefined;
};

export const payloadStat = (payload: UnknownRecord | null | undefined): PayloadStat | undefined => {
    const component = envelopeComponent(payload, ['stat_card']);
    const value = component?.['value'];
    const label = nonBlank(component?.['label']);
    const period = nonBlank(component?.['period']);

    if (typeof value !== 'number' || !label || !period) {
        return undefined;
    }

    const unit = asUnit(component?.['unit']);
    const change = asChange(component?.['change']);

    return {
        value,
        label,
        period,
        ...(unit !== undefined ? { unit } : {}),
        ...(change ? { change } : {}),
    };
};

export type PayloadProvenance = {
    citation: string | null;
    sources: Source[];
    dataThrough: string | null;
    lastRefreshed: string | null;
    held: HeldPeriod[];
    leftOut: string[];
    leftOutCodes: string[];
};

const asSource = (value: unknown): Source | undefined => {
    const record = asRecord(value);
    const id = nonBlank(record?.['id']);
    const name = nonBlank(record?.['name']);

    return id && name
        ? {
              id,
              name,
              licence: nonBlank(record?.['licence']) ?? '',
              publisher: nonBlank(record?.['publisher']) ?? null,
              url: nonBlank(record?.['url']) ?? null,
              retrieved: nonBlank(record?.['retrieved']) ?? null,
              ref: nonBlank(record?.['ref']) ?? null,
          }
        : undefined;
};

export const payloadProvenance = (
    payload: UnknownRecord | null | undefined,
): PayloadProvenance | undefined => {
    const provenance = asRecord(payload?.['provenance']);
    const sources = provenance?.['sources'];

    if (!provenance || !Array.isArray(sources)) {
        return undefined;
    }

    const freshness = asRecord(provenance['freshness']);
    const warnings = provenance['warnings'];
    const gaps = (Array.isArray(warnings) ? warnings : [])
        .map(asRecord)
        .filter((warning) => warning?.['kind'] === 'coverage_gap' && nonBlank(warning['detail']));
    const texts = (key: 'detail' | 'code') =>
        gaps.map((gap) => nonBlank(gap?.[key])).filter((text) => text !== undefined);

    return {
        citation: nonBlank(provenance['citation']) ?? null,
        sources: sources.map(asSource).filter((source) => source !== undefined),
        dataThrough: nonBlank(freshness?.['data_through']) ?? null,
        lastRefreshed: nonBlank(freshness?.['last_refreshed']) ?? null,
        held: readHeld(freshness?.['held']),
        leftOut: texts('detail'),
        leftOutCodes: texts('code'),
    };
};

export type DescriptionRead = ReturnType<typeof readDescription>;

export const warnDescriptionRefused = (
    componentId: unknown,
    revision: unknown,
    reason: string,
): void => {
    console.warn('card description refused; showing the legacy panel', {
        componentId,
        revision,
        reason,
    });
};

// A gap at `about.unit` says that the rows are in several units.
const withRowsUnit = (description: unknown, rows: unknown): unknown => {
    const stated = asRecord(description);
    const about = asRecord(stated?.['about']);
    const gaps = stated?.['gaps'];
    const label = Array.isArray(rows) ? nonBlank(asRecord(rows[0])?.['unit_label']) : undefined;

    return about?.['unit'] === null && label && Array.isArray(gaps) && !gaps.includes('about.unit')
        ? { ...stated, about: { ...about, unit: { label } } }
        : description;
};

export const describedPayload = (
    payload: UnknownRecord,
    description: unknown,
    rows?: unknown,
): UnknownRecord =>
    description === undefined || description === null
        ? payload
        : { ...payload, description: withRowsUnit(description, rows) };

/** Undefined for a payload without a description, such as a card issued before they existed. A
 *  refused one is logged here, so each frame's reader calls this once and hands on the result. */
export const payloadDescription = (
    payload: UnknownRecord | null | undefined,
): DescriptionRead | undefined => {
    const value = payload?.['description'];

    if (value === undefined) {
        return undefined;
    }

    const read = readDescription(value);

    if ('refused' in read) {
        warnDescriptionRefused(payload?.['component_id'], payload?.['revision'], read.refused);
    }

    return read;
};

export const frameDescription = (frame: {
    payload?: UnknownRecord | null;
    description?: unknown;
}): DescriptionRead | undefined =>
    frame.payload
        ? payloadDescription(describedPayload(frame.payload, frame.description))
        : undefined;

export const describedBy = (read: DescriptionRead | undefined): Description | undefined =>
    read && 'description' in read ? read.description : undefined;
