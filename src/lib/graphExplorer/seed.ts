/**
 * A seed for a new dataset in dfo-pipelines' minimal layout, with columns from an existing
 * dataset's patterns and rows from pasted codes. Cells are pre-filled only when the patterns'
 * StatVar counts sum to the dataset's, since the usage document can list patterns for part of a
 * dataset.
 *
 * The CSV is verbatim for dbt, so a leading `=`, `+`, `-` or `@` stays, and `formulaRows` names the
 * rows a spreadsheet would run as a formula.
 */
import {
    queryString,
    queryValue,
    writeCarried,
    type Carried,
    type QueryReader,
} from './explore.ts';
import { scan } from './delimited.ts';
import { firstMatches, listHead, textFilter, type ListHead, type Matches } from './lists.ts';
import type { Model } from './model.ts';
import { SEED_PATH } from './paths.ts';
import { toCsv } from './sheet.ts';
import type { ProvenanceUsage, SchemaPattern } from './wire.ts';

export type SeedSource = Pick<ProvenanceUsage, 'stat_var_count' | 'patterns' | 'constraint_values'>;

export type SeedDataset = SeedSource & { readonly id: string; readonly label: string };

type IdentityName =
    | 'population_type'
    | 'measured_property'
    | 'stat_type'
    | 'measurement_qualifier'
    | 'measurement_denominator';

export type SeedColumn = {
    readonly name: string;
    readonly kind: 'reference' | 'identity' | 'constraint' | 'extra';
    readonly property: string | null;
    readonly fill: string;
    readonly description: string;
};

export type SeedChoice = {
    readonly dropped: readonly string[];
    readonly added: readonly string[];
};

export const NO_SEED_CHOICE: SeedChoice = Object.freeze({ dropped: [], added: [] });

/** `includesIMFCredit` is `includes_imf_credit`. Reading a header back uses it too (pasted.ts). */
export const columnName = (property: string): string =>
    property.replace(/(?<=[a-z0-9])(?=[A-Z])|(?<=[A-Z])(?=[A-Z][a-z])/g, '_').toLowerCase();

export const datasetConstraints = (dataset: Pick<SeedDataset, 'patterns'>): readonly string[] => [
    ...new Set(dataset.patterns.flatMap((pattern) => pattern.constraint_properties)),
];

/** The `drop` list that starts a table with the combination's columns only. */
export const dropsOutside = (
    dataset: Pick<SeedDataset, 'patterns'>,
    split: readonly string[],
): readonly string[] => {
    const kept = new Set(split);
    return datasetConstraints(dataset).filter((property) => !kept.has(property));
};

/** Drops every other dataset constraint, and adds nothing. */
export const splitChoice = (
    dataset: Pick<SeedDataset, 'patterns'>,
    split: readonly string[],
): SeedChoice => ({ dropped: dropsOutside(dataset, split), added: [] });

export const constraintFilter = (
    model: Pick<Model, 'label'>,
    text: string,
): ((property: string) => boolean) | null =>
    textFilter(text, (property: string) => [columnName(property), model.label(property), property]);

export const constraintsByShare = (dataset: Pick<SeedDataset, 'patterns'>): readonly string[] => {
    const share = new Map<string, number>();
    for (const pattern of dataset.patterns) {
        for (const property of pattern.constraint_properties) {
            share.set(property, (share.get(property) ?? 0) + pattern.stat_var_count);
        }
    }
    return datasetConstraints(dataset).toSorted(
        (a, b) => (share.get(b) ?? 0) - (share.get(a) ?? 0),
    );
};

/**
 * The head, plus every box past it that is ticked or that the reader toggled (`touched`), so a
 * toggled box stays under the pointer once unticked. Offers no "All N" when the boxes on show are
 * already all of them.
 */
export const constraintBoxes = (
    dataset: Pick<SeedDataset, 'patterns'>,
    {
        dropped,
        touched = [],
        open,
    }: { dropped: readonly string[]; touched?: readonly string[]; open: boolean },
): ListHead<string> => {
    const ordered = constraintsByShare(dataset);
    const unticked = new Set(dropped);
    const toggled = new Set(touched);
    const closed = listHead(ordered, {
        open: false,
        keep: (property) => !unticked.has(property) || toggled.has(property),
    });
    if (closed.shown.length === ordered.length) return { ...closed, long: false };
    return open ? listHead(ordered, { open: true }) : closed;
};

/** Past this many, no single source fills every column, so one combination's are used. */
export const ALL_CONSTRAINTS_UP_TO = 12;

/** Past ALL_CONSTRAINTS_UP_TO, all but the constraint set that most StatVars use. */
export const defaultDrops = (dataset: Pick<SeedDataset, 'patterns'>): readonly string[] => {
    if (datasetConstraints(dataset).length <= ALL_CONSTRAINTS_UP_TO) return [];
    const sets = new Map<string, { split: readonly string[]; statVars: number }>();
    for (const pattern of dataset.patterns) {
        if (pattern.constraint_properties.length === 0) continue;
        const key = JSON.stringify(pattern.constraint_properties.toSorted());
        const held = sets.get(key);
        if (held === undefined) {
            sets.set(key, {
                split: pattern.constraint_properties,
                statVars: pattern.stat_var_count,
            });
        } else held.statVars += pattern.stat_var_count;
    }
    let largest: { split: readonly string[]; statVars: number } | undefined;
    for (const set of sets.values()) {
        if (largest === undefined || set.statVars > largest.statVars) largest = set;
    }
    return largest === undefined ? [] : dropsOutside(dataset, largest.split);
};

/** Every entry `keep` names comes first, whatever the filter. */
export const keptThenMatches = (
    items: readonly string[],
    {
        keep,
        matches,
    }: { keep: (item: string) => boolean; matches: ((item: string) => boolean) | null },
): { readonly kept: readonly string[]; readonly rest: Matches<string> } => ({
    kept: items.filter(keep),
    rest: firstMatches(
        items.filter((item) => !keep(item)),
        matches,
    ),
});

export const activeConstraints = (
    dataset: Pick<SeedDataset, 'patterns'>,
    choice: SeedChoice = NO_SEED_CHOICE,
): readonly string[] => {
    const dropped = new Set(choice.dropped);
    return [...new Set([...datasetConstraints(dataset), ...choice.added])].filter(
        (property) => !dropped.has(property),
    );
};

const sharedValue = (patterns: readonly SchemaPattern[], field: keyof SchemaPattern): string => {
    const values = new Set(patterns.map((pattern) => pattern[field]));
    if (values.size !== 1) return '';
    const [value] = values;
    return typeof value === 'string' && value !== '' ? `dcid:${value}` : '';
};

const IDENTITY_DESCRIPTIONS: Readonly<Record<IdentityName, string>> = {
    population_type: 'The class the StatVar counts, as a dcid: node id.',
    measured_property: 'The property the StatVar measures, as a dcid: node id.',
    stat_type: 'How the value is read (for example measuredValue), as a dcid: node id.',
    measurement_qualifier:
        'The qualifier of the measurement (for example Nominal), as a dcid: node id.',
    measurement_denominator:
        'The StatVar this one is a ratio of, as a dcid: node id. Empty for none.',
};

const patternsCover = (dataset: SeedSource): boolean =>
    dataset.patterns.reduce((sum, pattern) => sum + pattern.stat_var_count, 0) ===
    dataset.stat_var_count;

/** Filled only when every StatVar of the dataset has the value. */
const sharedConstraint = (dataset: SeedSource, property: string): string => {
    if (!dataset.patterns.every((pattern) => pattern.constraint_properties.includes(property))) {
        return '';
    }
    const values = dataset.constraint_values.find((entry) => entry.property === property)?.values;
    const [only] = values?.length === 1 ? values : [];
    return only !== undefined && only.stat_var_count === dataset.stat_var_count
        ? `dcid:${only.value}`
        : '';
};

export function seedColumns(
    dataset: SeedSource,
    choice: SeedChoice = NO_SEED_CHOICE,
): readonly SeedColumn[] {
    const covered = patternsCover(dataset);
    const column = (
        name: string,
        kind: SeedColumn['kind'],
        description: string,
        fill = '',
        property: string | null = null,
    ): SeedColumn => Object.freeze({ name, kind, property, fill, description });
    const identity = (name: IdentityName): SeedColumn =>
        column(
            name,
            'identity',
            IDENTITY_DESCRIPTIONS[name],
            covered ? sharedValue(dataset.patterns, name) : '',
        );
    const constraint = (property: string): SeedColumn =>
        column(
            columnName(property),
            'constraint',
            `The value of the constraint property ${property}, as a dcid: node id. Empty for no constraint.`,
            covered ? sharedConstraint(dataset, property) : '',
            property,
        );
    return Object.freeze([
        column('source_code', 'reference', "The source's own code for the row."),
        column('statvar_name', 'reference', 'The name of the StatVar, from the source label.'),
        identity('population_type'),
        identity('measured_property'),
        identity('stat_type'),
        identity('measurement_qualifier'),
        ...activeConstraints(dataset, choice).map(constraint),
        column('unit', 'extra', 'The unit of the value. Empty for none.'),
        column(
            'measurement_method',
            'extra',
            'How the value was measured (for example Modelled), as a dcid: node id. Empty for none.',
        ),
        identity('measurement_denominator'),
    ]);
}

/** `merged` counts the pasted lines that repeated an earlier code. */
export type SeedRows = {
    readonly rows: readonly (readonly string[])[];
    readonly merged: number;
};

/**
 * One row per code: a line's first tab-separated cell is the code and its second the label, read
 * with a spreadsheet's quotes. A repeated code is merged into its first row, which takes the first
 * label any of its lines give.
 */
export function seedRows(columns: readonly SeedColumn[], pasted: string): SeedRows {
    const labels = new Map<string, string>();
    let merged = 0;
    for (const [first = '', second = ''] of scan(pasted, '\t').records) {
        const code = first.trim();
        if (code === '') continue;
        const label = second.trim();
        const held = labels.get(code);
        if (held !== undefined) merged += 1;
        if (held === undefined || held === '') labels.set(code, label);
    }
    const rows = [...labels].map(([code, label]) =>
        columns.map((column) => {
            if (column.name === 'source_code') return code;
            if (column.name === 'statvar_name') return label;
            return column.fill;
        }),
    );
    return { rows, merged };
}

export const seedCsv = (
    columns: readonly SeedColumn[],
    rows: readonly (readonly string[])[],
): string => toCsv([columns.map((column) => column.name), ...rows], { verbatim: true });

/** Cells starting with `=`, `+`, `-` or `@`, which a spreadsheet may run as a formula. */
export const formulaRows = (rows: readonly (readonly string[])[]): number[] =>
    rows.flatMap((row, index) =>
        row.slice(0, 2).some((cell) => /^[=+\-@]/.test(cell)) ? [index] : [],
    );

export const NEW_SEED_NAME = 'new_indicator_mapping';

/** No test on the identity columns: a row that reuses a StatVar leaves them empty. */
export function seedsYml(name: string, columns: readonly SeedColumn[]): string {
    const lines = [
        'version: 2',
        '',
        'seeds:',
        `  - name: ${name}`,
        '    config:',
        '      column_types:',
        ...columns.map((column) => `        ${column.name}: string`),
        '    columns:',
    ];
    for (const column of columns) {
        lines.push(
            `      - name: ${column.name}`,
            `        description: ${JSON.stringify(column.description)}`,
        );
        if (column.name === 'source_code') {
            lines.push('        data_tests:', '          - unique', '          - not_null');
        }
    }
    return `${lines.join('\n')}\n`;
}

export type SeedQuery = {
    readonly dataset: string | null;
    /** Null when the URL has no drop list, so the dataset's default applies. */
    readonly dropped: readonly string[] | null;
    readonly added: readonly string[];
};

export const NO_SEED_QUERY: SeedQuery = Object.freeze({ dataset: null, dropped: null, added: [] });

const readList = (params: QueryReader, name: string): readonly string[] => [
    ...new Set((queryValue(params, name) ?? '').split(',').filter((id) => id !== '')),
];

export const readSeedQuery = (params: QueryReader): SeedQuery => ({
    dataset: queryValue(params, 'dataset'),
    dropped: params.get('drop') === null ? null : readList(params, 'drop'),
    added: readList(params, 'add'),
});

export const seedQuery = (query: SeedQuery, carried: Carried): string => {
    const params = new URLSearchParams();
    if (query.dataset !== null) params.set('dataset', query.dataset);
    if (query.dropped !== null) params.set('drop', query.dropped.join(','));
    if (query.added.length > 0) params.set('add', query.added.join(','));
    writeCarried(params, carried);
    return queryString(params);
};

export const seedHref = (query: Partial<SeedQuery>, carried: Carried): string =>
    `${SEED_PATH}${seedQuery({ ...NO_SEED_QUERY, ...query }, carried)}`;
