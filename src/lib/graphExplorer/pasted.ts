import { plural } from './counts.ts';
import { scan } from './delimited.ts';
import type { Model } from './model.ts';
import { columnName } from './seed.ts';
import {
    CHECK_MAX_CONSTRAINT_PROPERTIES,
    CHECK_MAX_OBSERVATION_PROPERTIES,
    CHECK_MAX_STRING_LENGTH,
    type SchemaCheckRow,
    type SchemaFinding,
} from './wire.ts';

export type PastedRange = {
    readonly header: readonly string[];
    readonly rows: readonly (readonly string[])[];
};

const delimiterOf = (text: string): '\t' | ',' =>
    scan(text, '\t,', 1).split.has('\t') ? '\t' : ',';

/** One leading byte-order mark and trailing blank rows are dropped. */
export function parsePasted(pasted: string): PastedRange {
    const text = pasted.startsWith('\uFEFF') ? pasted.slice(1) : pasted;
    const { records } = scan(text, delimiterOf(text));
    while (records.length > 0 && isBlank(records[records.length - 1] ?? [])) records.pop();
    const [header = [], ...rows] = records;
    return { header, rows };
}

const isBlank = (row: readonly string[]): boolean => row.every((cell) => cell.trim() === '');

export const DEFINITION_FIELDS = [
    'dcid',
    'populationType',
    'measuredProperty',
    'statType',
    'measurementQualifier',
    'measurementDenominator',
    'observationProperties',
] as const;

export type DefinitionField = (typeof DEFINITION_FIELDS)[number];

export type ColumnTarget =
    | { readonly kind: 'definition'; readonly field: DefinitionField }
    | { readonly kind: 'property'; readonly property: string }
    | { readonly kind: 'ignored' };

export type MappedColumn = {
    readonly index: number;
    readonly header: string;
    readonly wanted: ColumnTarget;
    readonly target: ColumnTarget;
    readonly duplicateOf: number | null;
    readonly skip: SkipReason | null;
    readonly defaultSkip: SkipReason | null;
    /** The model property the header names, used by a switch to a property. */
    readonly candidate: string | null;
};

/**
 * Why a column is not checked:
 * - `no_field`: the header names no property or field the model knows.
 * - `never_constraint`: the header is in NEVER_CONSTRAINT.
 * - `codes`: in a seed, a property column of source codes, with no `dcid:` cell.
 * - `duplicate`: an earlier column has the same property or field.
 * - `switched`: the reader set the column to ignored.
 */
export type SkipReason = 'no_field' | 'never_constraint' | 'codes' | 'duplicate' | 'switched';

/** Headers that read as a property by name yet are never constraints of a StatVar. */
export const NEVER_CONSTRAINT: ReadonlySet<string> = new Set([
    'unit',
    'measurement_method',
    'entity_property',
    'name',
    'statvar_name',
    'constraint_properties',
]);

/** A seed has no `dcid` column. StatVar output (`dc_<dataset>_statvars`) has one. */
export type PastedKind = 'seed' | 'statvars';

export type Mapping = readonly MappedColumn[];

const targetKey = (target: ColumnTarget): string | null => {
    if (target.kind === 'definition') return `definition:${target.field}`;
    return target.kind === 'property' ? `property:${target.property}` : null;
};

export const sameReading = (a: Mapping, b: Mapping): boolean =>
    a.length === b.length &&
    a.every((column, at) => {
        const other = b[at];
        return (
            other !== undefined &&
            column.header === other.header &&
            targetKey(column.target) === targetKey(other.target) &&
            column.skip === other.skip &&
            column.duplicateOf === other.duplicateOf
        );
    });

/** The first column wanting a property or field keeps it, and each later one is ignored. */
const settle = (columns: readonly MappedColumn[]): Mapping => {
    const first = new Map<string, number>();
    return columns.map((column) => {
        const key = targetKey(column.wanted);
        const holder = key === null ? undefined : first.get(key);
        if (key !== null && holder === undefined) first.set(key, column.index);
        const duplicateOf = holder ?? null;
        const target: ColumnTarget = duplicateOf === null ? column.wanted : { kind: 'ignored' };
        const skip: SkipReason | null =
            duplicateOf !== null
                ? 'duplicate'
                : target.kind === 'ignored'
                  ? (column.defaultSkip ?? 'switched')
                  : null;
        const unchanged =
            column.duplicateOf === duplicateOf &&
            column.skip === skip &&
            (duplicateOf === null
                ? column.target === column.wanted
                : column.target.kind === 'ignored');
        return unchanged ? column : { ...column, target, duplicateOf, skip };
    });
};

export const camelCase = (name: string): string =>
    name.replace(/_+([a-z0-9])/gi, (_, char: string) => char.toUpperCase());

const fieldOf = (header: string): DefinitionField | undefined =>
    DEFINITION_FIELDS.find((field) => field === header || field === camelCase(header));

export const pastedKind = (headers: readonly string[]): PastedKind =>
    headers.some((header) => fieldOf(header.trim()) === 'dcid') ? 'statvars' : 'seed';

/** In order of the tiers, so a DFO property wins over an outside model's. */
const propertyOf = (header: string, tiers: readonly (readonly string[])[]) => {
    for (const properties of tiers) {
        if (properties.includes(header)) return header;
        const named = properties.filter((id) => columnName(id) === header);
        if (named.length > 0) return named.length === 1 ? named[0] : undefined;
    }
    return undefined;
};

export type HeaderOptions = {
    /** The sheet's dataset is a base or UN one, whose headers may name outside properties. */
    readonly outsideDataset?: boolean;
};

/** A seed copied from a base or UN dataset names properties the schema lacks (`sex`). */
const headerProperties = (
    model: Model,
    { outsideDataset = false }: HeaderOptions,
): readonly (readonly string[])[] => {
    const held = model.nodes
        .filter((node) => model.kind(node.ref) === 'property')
        .map((node) => node.ref);
    if (!outsideDataset) return [held];
    const known = new Set(held);
    const outside = model.usageDocuments
        .flatMap((document) => document.terms ?? [])
        .filter((term) => term.types.includes('Property') && !known.has(term.ref))
        .map((term) => term.ref);
    return [held, [...new Set(outside)]];
};

/**
 * In a seed, a property column is skipped as source codes when it has a filled cell, no `dcid:`
 * cell, and a cell that names no member of the property's value list. A column of bare members is
 * checked, and `prefixFindings` flags each cell. Only the rows `rowsToCheck` sends count, so a row
 * that reuses a StatVar does not. StatVar output checks every column that maps.
 */
export function mapHeaders(
    model: Model,
    headers: readonly string[],
    rows: readonly (readonly string[])[] = [],
    options: HeaderOptions = {},
): Mapping {
    const properties = headerProperties(model, options);
    const seed = pastedKind(headers) === 'seed';
    const identity = IDENTITY_FIELDS.flatMap((field) => {
        const index = headers.findIndex((header) => fieldOf(header.trim()) === field);
        return index === -1 ? [] : [index];
    });
    const sent = rows.filter((cells) => !isBlank(cells) && !reusesStatVar(identity, cells));
    const holdsCodes = (index: number, property: string): boolean => {
        const cells = sent.map((row) => (row[index] ?? '').trim()).filter((cell) => cell !== '');
        if (cells.length === 0 || cells.some((cell) => cell.startsWith('dcid:'))) return false;
        const members = new Set(model.valueListOfProperty(property)?.members);
        return !cells.every((cell) => members.has(cell));
    };
    return settle(
        headers.map((raw, index): MappedColumn => {
            const header = raw.trim();
            const field = fieldOf(header);
            const never = field === undefined && NEVER_CONSTRAINT.has(columnName(header));
            const property =
                field === undefined && !never ? propertyOf(header, properties) : undefined;
            let wanted: ColumnTarget = { kind: 'ignored' };
            let defaultSkip: SkipReason | null = null;
            if (field !== undefined) wanted = { kind: 'definition', field };
            else if (never) defaultSkip = 'never_constraint';
            else if (property === undefined) defaultSkip = 'no_field';
            else if (seed && holdsCodes(index, property)) defaultSkip = 'codes';
            else wanted = { kind: 'property', property };
            return {
                index,
                header,
                wanted,
                target: wanted,
                duplicateOf: null,
                skip: null,
                defaultSkip,
                candidate: property ?? null,
            };
        }),
    );
}

/**
 * Overrides the default skip. A header no property matches is sent as typed, and the check reports
 * it when the graph lacks it. Duplicates are settled again, so ignoring the first of two columns
 * hands its property to the second.
 */
export function switchColumn(mapping: Mapping, index: number, to: 'property' | 'ignored'): Mapping {
    return settle(
        mapping.map((column) => {
            if (column.index !== index) return column;
            const wanted: ColumnTarget =
                to === 'ignored'
                    ? { kind: 'ignored' }
                    : { kind: 'property', property: column.candidate ?? column.header };
            return {
                ...column,
                wanted,
                target: wanted,
                duplicateOf: null,
                defaultSkip: to === 'ignored' ? (column.defaultSkip ?? 'switched') : null,
            };
        }),
    );
}

export type ColumnSwitch = { readonly header: string; readonly to: 'property' | 'ignored' };

/** Editing the rows keeps every choice, and editing a header drops only that column's. */
export function applySwitches(
    mapping: Mapping,
    switches: ReadonlyMap<number, ColumnSwitch>,
): Mapping {
    let switched = mapping;
    for (const [index, { header, to }] of switches) {
        if (mapping[index]?.header === header) switched = switchColumn(switched, index, to);
    }
    return switched;
}

/** As the reader sees it, with the header as row 1. */
export const sheetRow = (dataIndex: number): number => dataIndex + 2;

export type SheetCheck = {
    readonly rows: readonly SchemaCheckRow[];
    readonly sheetRows: readonly number[];
    readonly skipped: readonly number[];
};

/** Without the leading `dcid:` that dcp-tools sheets write. */
const nodeRef = (cell: string): string =>
    cell.startsWith('dcid:') ? cell.slice('dcid:'.length).trim() : cell;

const IDENTITY_FIELDS = ['populationType', 'measuredProperty', 'statType'] as const;

/** Such a row reuses a StatVar defined elsewhere. False when the sheet has no identity column. */
const reusesStatVar = (identity: readonly number[], cells: readonly string[]): boolean =>
    identity.length > 0 && identity.every((index) => nodeRef((cells[index] ?? '').trim()) === '');

/**
 * Blank rows are skipped, and so are seed rows that reuse a StatVar, which `skipped` names. StatVar
 * output sends every nonblank row, since each defines the StatVar its `dcid` names. An empty cell
 * is sent as null, and the route reports a missing measured property as a finding.
 */
export function rowsToCheck(mapping: Mapping, rows: readonly (readonly string[])[]): SheetCheck {
    const checked: SchemaCheckRow[] = [];
    const sheetRows: number[] = [];
    const skipped: number[] = [];
    const seed = pastedKind(mapping.map(({ header }) => header)) === 'seed';
    const identity = IDENTITY_FIELDS.flatMap((field) =>
        mapping.flatMap(({ target, index }) =>
            target.kind === 'definition' && target.field === field ? [index] : [],
        ),
    );
    rows.forEach((cells, dataIndex) => {
        if (isBlank(cells)) return;
        const cell = (index: number): string => nodeRef((cells[index] ?? '').trim());
        const definition = (field: DefinitionField): string => {
            const column = mapping.find(
                ({ target }) => target.kind === 'definition' && target.field === field,
            );
            return column === undefined ? '' : cell(column.index);
        };
        if (seed && reusesStatVar(identity, cells)) {
            skipped.push(sheetRow(dataIndex));
            return;
        }
        const constraints: Record<string, string> = {};
        for (const { target, index } of mapping) {
            if (target.kind !== 'property') continue;
            const value = cell(index);
            if (value !== '') constraints[target.property] = value;
        }
        const optional = (field: DefinitionField): string | null => definition(field) || null;
        checked.push({
            dcid: optional('dcid'),
            population_type: optional('populationType'),
            measured_property: optional('measuredProperty'),
            stat_type: optional('statType'),
            measurement_qualifier: optional('measurementQualifier'),
            measurement_denominator: optional('measurementDenominator'),
            constraint_properties: constraints,
            observation_properties: definition('observationProperties')
                .split(',')
                .map((id) => nodeRef(id.trim()))
                .filter((id) => id !== ''),
        });
        sheetRows.push(sheetRow(dataIndex));
    });
    return { rows: checked, sheetRows, skipped };
}

/** What the check route would refuse with a 400. Other faults come back as findings. */
export type SheetProblemCode =
    | 'too_many_constraint_properties'
    | 'too_many_observation_properties'
    | 'header_too_long'
    | 'value_too_long';

export type SheetProblem = {
    readonly code: SheetProblemCode;
    readonly column: number | null;
    readonly header: string | null;
    readonly rows: readonly number[];
};

/** Counted in code points, as the route counts. */
const tooLong = (text: string): boolean =>
    text.length > CHECK_MAX_STRING_LENGTH && [...text].length > CHECK_MAX_STRING_LENGTH;

const STRING_FIELDS = [
    ['dcid', 'dcid'],
    ['populationType', 'population_type'],
    ['measuredProperty', 'measured_property'],
    ['statType', 'stat_type'],
    ['measurementQualifier', 'measurement_qualifier'],
    ['measurementDenominator', 'measurement_denominator'],
] as const satisfies readonly (readonly [DefinitionField, keyof SchemaCheckRow])[];

/** One problem per cause and column. `sheet` must be what `rowsToCheck` built from `mapping`. */
export function sheetProblems(mapping: Mapping, { rows, sheetRows }: SheetCheck): SheetProblem[] {
    const problems: SheetProblem[] = [];
    const columnOf = (field: DefinitionField) =>
        mapping.find(({ target }) => target.kind === 'definition' && target.field === field);
    const add = (
        code: SheetProblemCode,
        column: MappedColumn | undefined,
        at: (row: SchemaCheckRow) => boolean,
    ) => {
        const faulty = sheetRows.filter((_, index) => at(rows[index]!));
        if (faulty.length === 0) return;
        problems.push({
            code,
            column: column?.index ?? null,
            header: column?.header ?? null,
            rows: faulty,
        });
    };

    for (const [field, key] of STRING_FIELDS) {
        add('value_too_long', columnOf(field), (row) => {
            const value = row[key];
            return typeof value === 'string' && tooLong(value);
        });
    }
    const observations = columnOf('observationProperties');
    add('value_too_long', observations, (row) => (row.observation_properties ?? []).some(tooLong));
    add(
        'too_many_observation_properties',
        observations,
        (row) => (row.observation_properties ?? []).length > CHECK_MAX_OBSERVATION_PROPERTIES,
    );
    add(
        'too_many_constraint_properties',
        undefined,
        (row) =>
            Object.keys(row.constraint_properties ?? {}).length > CHECK_MAX_CONSTRAINT_PROPERTIES,
    );
    for (const column of mapping) {
        const { target } = column;
        if (target.kind !== 'property') continue;
        const value = (row: SchemaCheckRow) => row.constraint_properties?.[target.property];
        if (tooLong(target.property)) {
            add('header_too_long', column, (row) => value(row) !== undefined);
        }
        add('value_too_long', column, (row) => {
            const cell = value(row);
            return typeof cell === 'string' && tooLong(cell);
        });
    }
    return problems;
}

const NAMED_ROWS = 5;

const rowsText = (rows: readonly number[]): string => {
    const named = rows.slice(0, NAMED_ROWS).map(String);
    const rest = rows.length - named.length;
    const parts = rest > 0 ? [...named, `${rest.toLocaleString('en-GB')} more`] : named;
    const list =
        parts.length < 2
            ? (parts[0] ?? '')
            : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`;
    return `${rows.length === 1 ? 'row' : 'rows'} ${list}`;
};

export function sheetProblemText(problem: SheetProblem): string {
    const column = `Column ${problem.header || '(no header)'}`;
    const on = rowsText(problem.rows);
    switch (problem.code) {
        case 'too_many_constraint_properties':
            return `${on.charAt(0).toUpperCase()}${on.slice(1)} ${problem.rows.length === 1 ? 'fills' : 'fill'} more than ${plural(CHECK_MAX_CONSTRAINT_PROPERTIES, 'property column')}, the most one row can have. Set some columns to Ignored.`;
        case 'too_many_observation_properties':
            return `${column} names more than ${plural(CHECK_MAX_OBSERVATION_PROPERTIES, 'observation property', 'observation properties')} on ${on}, the most one row can have.`;
        case 'header_too_long':
            return `${column} is read as a property, but its header is longer than ${CHECK_MAX_STRING_LENGTH} characters. Rename the header, or set the column to Ignored.`;
        case 'value_too_long':
            return `${column} holds a value longer than ${CHECK_MAX_STRING_LENGTH} characters on ${on}. Shorten it, or set the column to Ignored.`;
    }
}

export function findingColumn(mapping: Mapping, finding: SchemaFinding): number | null {
    const column = mapping.find(({ target }) =>
        finding.field === 'constraint_properties'
            ? target.kind === 'property' && target.property === finding.property
            : target.kind === 'definition' && target.field === camelCase(finding.field),
    );
    return column?.index ?? null;
}

export type PrefixFinding = {
    readonly code: 'missing_prefix';
    readonly column: number;
    readonly header: string;
    readonly row: number;
    readonly value: string;
};

/**
 * Only where the column also has `dcid:` cells or, with `model`, every filled cell names a member
 * of the property's value list. The cells are still sent to the check. StatVar output has bare
 * values by design and gets no findings.
 */
export function prefixFindings(
    kind: PastedKind,
    mapping: Mapping,
    rows: readonly (readonly string[])[],
    sheet: SheetCheck,
    model?: Model,
): PrefixFinding[] {
    if (kind !== 'seed') return [];
    const sent = new Set(sheet.sheetRows);
    const found: PrefixFinding[] = [];
    for (const { index, header, target } of mapping) {
        if (target.kind !== 'property') continue;
        const cells = rows
            .map((cells, dataIndex) => ({
                row: sheetRow(dataIndex),
                value: (cells[index] ?? '').trim(),
            }))
            .filter(({ row }) => sent.has(row));
        const present = cells.filter(({ value }) => value !== '');
        const members = new Set(model?.valueListOfProperty(target.property)?.members);
        const bareMembers = present.length > 0 && present.every(({ value }) => members.has(value));
        if (!bareMembers && !present.some(({ value }) => value.startsWith('dcid:'))) continue;
        for (const { row, value } of present) {
            if (!value.startsWith('dcid:'))
                found.push({ code: 'missing_prefix', column: index, header, row, value });
        }
    }
    return found;
}

export type ReadSummary = {
    readonly kind: PastedKind;
    /** Sent and skipped rows, blank rows excluded. */
    readonly rows: number;
    readonly skippedRows: number;
    readonly checked: readonly { readonly index: number; readonly header: string }[];
    readonly skipped: readonly {
        readonly index: number;
        readonly header: string;
        readonly reason: SkipReason;
    }[];
};

export function readSummary(kind: PastedKind, mapping: Mapping, sheet: SheetCheck): ReadSummary {
    const named = mapping.filter(({ header }) => header !== '');
    return {
        kind,
        rows: sheet.rows.length + sheet.skipped.length,
        skippedRows: sheet.skipped.length,
        checked: named
            .filter(({ skip }) => skip === null)
            .map(({ index, header }) => ({ index, header })),
        skipped: named.flatMap(({ index, header, skip }) =>
            skip === null ? [] : [{ index, header, reason: skip }],
        ),
    };
}

export type PastedRead = {
    readonly range: PastedRange;
    readonly mapping: Mapping;
    readonly sheet: SheetCheck;
    readonly summary: ReadSummary;
    readonly prefixFindings: readonly PrefixFinding[];
};

const readRange = (
    model: Model,
    range: PastedRange,
    mapped: Mapping,
    switches: ReadonlyMap<number, ColumnSwitch>,
): PastedRead => {
    const kind = pastedKind(range.header);
    const mapping = applySwitches(mapped, switches);
    const sheet = rowsToCheck(mapping, range.rows);
    return {
        range,
        mapping,
        sheet,
        summary: readSummary(kind, mapping, sheet),
        prefixFindings: prefixFindings(kind, mapping, range.rows, sheet, model),
    };
};

export function readPasted(
    model: Model,
    text: string,
    switches: ReadonlyMap<number, ColumnSwitch> = new Map(),
    options: HeaderOptions = {},
): PastedRead {
    const range = parsePasted(text);
    return readRange(model, range, mapHeaders(model, range.header, range.rows, options), switches);
}

/** Reuses `read`'s parsed range. `read` must have no switches applied. */
export const switchRead = (
    model: Model,
    read: PastedRead,
    switches: ReadonlyMap<number, ColumnSwitch>,
): PastedRead => readRange(model, read.range, read.mapping, switches);

const SKIP_REASONS = [
    'no_field',
    'never_constraint',
    'codes',
    'duplicate',
    'switched',
] as const satisfies readonly SkipReason[];

const REASON_TEXT: Record<SkipReason, readonly [string, string]> = {
    no_field: ['the check has no field for it', 'the check has no field for them'],
    never_constraint: ['never a constraint', 'never constraints'],
    codes: ['holds codes', 'hold codes'],
    duplicate: ['repeats an earlier column', 'repeat earlier columns'],
    switched: ['set to ignored', 'set to ignored'],
};

const listText = (names: readonly string[]): string =>
    names.length < 2 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;

export function readSummaryText(summary: ReadSummary): string {
    const kind =
        summary.kind === 'seed' ? 'a seed (no dcid column)' : 'StatVar output (dcid column)';
    const one = summary.skippedRows === 1;
    const skippedRows =
        summary.skippedRows === 0
            ? ''
            : `, ${plural(summary.skippedRows, 'row')} skipped (${one ? 'it fills' : 'they fill'} no population type, measured property or stat type, so ${one ? 'it reuses' : 'they reuse'} a StatVar defined elsewhere)`;
    const lines = [`Read as ${kind}, ${plural(summary.rows, 'row')}${skippedRows}.`];
    if (summary.rows > 0 && summary.skippedRows === summary.rows) {
        lines.push('There is nothing to check until a row fills one of those columns.');
    }
    lines.push(`Checked: ${plural(summary.checked.length, 'column')}.`);
    const reasons = SKIP_REASONS.flatMap((reason) => {
        const names = summary.skipped.filter((column) => column.reason === reason);
        return names.length === 0
            ? []
            : [
                  `${listText(names.map(({ header }) => header))} (${REASON_TEXT[reason][names.length === 1 ? 0 : 1]})`,
              ];
    });
    if (reasons.length > 0) lines.push(`Not checked: ${reasons.join(', ')}.`);
    return lines.join(' ');
}
