/**
 * The Graph API's schema documents, and a guard per response that refuses an unexpected shape
 * before any screen reads it. Members keep the server's snake case: `sub_class_of` is `subClassOf`.
 * A member from a list that may grow (`declared_by`, a finding's `code`) passes as any string.
 */
import { asRecord } from '../asRecord.ts';

export const DECLARERS = ['dfo', 'base', 'un_system'] as const;

export type Declarer = (typeof DECLARERS)[number];

/** The server may send others. */
export const isDeclarer = (value: string): value is Declarer =>
    (DECLARERS as readonly string[]).includes(value);

export type SchemaInstances = {
    refs: string[];
    /**
     * False for a base class, listed only with the instances StatVars use, and for a capped read.
     */
    complete: boolean;
};

export type OpenValue = { readonly ref: string } | { readonly value: string };

export type OtherProperties = Readonly<Record<string, readonly OpenValue[]>>;

/** Every list is sorted. */
export type SchemaNode = {
    ref: string;
    /** Null when the graph names the node only by its dcid. */
    label: string | null;
    description: string | null;
    types: string[];
    alternate_name: string[];
    sub_class_of: string[];
    sub_property_of: string[];
    specialization_of: string[];
    domain_includes: string[];
    range_includes: string[];
    classification_code: string[];
    /**
     * Those of the node's `typeOf` arc. On a node view's neighbour, those of the arcs read from it,
     * so it can be empty.
     */
    provenances: string[];
    /** One of DECLARERS or another origin. Null when the graph names no declaring provenance. */
    declared_by: string | null;
    /** Null on every node but a Class that lists its instances. */
    instances: SchemaInstances | null;
    other_properties: OtherProperties;
};

export type SchemaDocument = {
    generation: string | null;
    nodes: SchemaNode[];
};

export type SchemaTerm = {
    ref: string;
    label: string | null;
    types: ('Class' | 'Property')[];
    provenances: string[];
    declared_by: string | null;
};

/** GET /internal/graph/schema/terms, and /terms/un_system for the UN System's. */
export type SchemaTerms = {
    generation: string | null;
    terms: SchemaTerm[];
};

export type GraphSearchVia = 'dcid' | 'name' | 'indicator';

/** Each part can fail alone. `labels` is the read of the hits' names and types. */
export type GraphSearchSource = 'dcid' | 'names' | 'dfo' | 'base' | 'un_system' | 'labels';

export type GraphSearchHit = {
    ref: string;
    label: string | null;
    types: string[];
    declared_by: string | null;
    via: GraphSearchVia;
};

/** GET /internal/graph/schema/search, with the parts that did not answer. */
export type GraphSearch = {
    query: string;
    hits: GraphSearchHit[];
    unavailable: GraphSearchSource[];
};

export type OutsideTerms = {
    readonly base?: SchemaTerms;
    readonly un?: SchemaTerms;
    readonly baseLoading: boolean;
};

/**
 * One row per ref. The UN System redeclares some base classes (`Dataset`, `Topic`), and the base
 * row wins. While the base list loads, the UN rows wait with it, so a shared ref never reads as UN
 * first and then flips to base. Once the base list has failed, the UN rows stand alone.
 */
export const outsideTermList = ({ base, un, baseLoading }: OutsideTerms): readonly SchemaTerm[] => {
    const baseTerms = base?.terms ?? [];
    if (un === undefined || baseLoading) return baseTerms;
    const seen = new Set(baseTerms.map((term) => term.ref));
    return [...baseTerms, ...un.terms.filter((term) => !seen.has(term.ref))];
};

export type SchemaPattern = {
    population_type: string | null;
    measured_property: string;
    stat_type: string | null;
    measurement_qualifier: string | null;
    measurement_denominator: string | null;
    constraint_properties: string[];
    observation_properties: string[];
    /** The denominator names no value or only provisional nodes. Absent on the DFO document. */
    measurement_denominator_unresolved?: boolean;
    stat_var_count: number;
    examples: string[];
};

export type SchemaValueCount = {
    value: string;
    stat_var_count: number;
};

export type SchemaConstraintValues = {
    property: string;
    values: SchemaValueCount[];
};

export type SchemaFacets = {
    units: string[];
    scaling_factors: string[];
    measurement_methods: string[];
    observation_periods: string[];
    currencies: string[];
};

export type ProvenanceUsage = {
    ref: string;
    label: string | null;
    description: string | null;
    stat_var_count: number;
    patterns: SchemaPattern[];
    /** A pattern's constraint property that names no value has no entry. */
    constraint_values: SchemaConstraintValues[];
    facets: SchemaFacets;
};

export type UsageTerm = {
    ref: string;
    /** Null when the arcs naming the node give no name, as for `Person`. */
    label: string | null;
    types: string[];
};

/** GET /internal/graph/schema/usage. `/base` and `/un_system` under it add `terms`. */
export type SchemaUsage = {
    provenances: ProvenanceUsage[];
    /** Every node an outside usage document names, sorted by ref. */
    terms?: UsageTerm[];
};

/** GET /internal/graph/schema/node/{dcid}. Has the shape of a SchemaDocument too. */
export type SchemaNodeView = {
    generation: string | null;
    /** Has every outgoing arc the graph has. `nodes` leaves it out. */
    centre: SchemaNode;
    /** Each has only the arcs that tie it to the centre or to the centre's `subClassOf` chain. */
    nodes: SchemaNode[];
    /**
     * Listings that stopped at their cap, so the view leaves out neighbours. `cutsOf` in
     * nodeView.ts maps each to what it cuts.
     */
    capped: CappedListing[];
};

export type CappedListing = { ref: string; property: string };

/** A node dcid, or a literal or null, which the check flags. */
export type CheckConstraintValue = string | number | boolean | null;

/** An empty string counts as absent. */
export type SchemaCheckRow = {
    dcid?: string | null;
    population_type?: string | null;
    measured_property?: string | null;
    stat_type?: string | null;
    measurement_qualifier?: string | null;
    measurement_denominator?: string | null;
    constraint_properties?: Record<string, CheckConstraintValue>;
    observation_properties?: string[];
};

export const CHECK_MAX_ROWS = 2000;

export const CHECK_MAX_CONSTRAINT_PROPERTIES = 16;

export const CHECK_MAX_OBSERVATION_PROPERTIES = 4;

/** Applies to every definition field, property name and constraint value. */
export const CHECK_MAX_STRING_LENGTH = 512;

/** How long the Graph API works on one check request before it answers 503 or 504. */
export const CHECK_DEADLINE_MS = 30_000;

export type SchemaCheckRequest = {
    rows: readonly SchemaCheckRow[];
};

export const FINDING_CODES = [
    'node_not_held',
    'node_provisional',
    'node_untyped',
    'value_missing',
    'not_a_property',
    'not_a_class',
    'value_outside_range',
    'property_outside_domain',
    'definition_differs',
    'origin_not_served',
    'not_a_node',
    'range_not_judged',
] as const;

export type FindingCode = (typeof FINDING_CODES)[number];

export const isFindingCode = (code: string): code is FindingCode =>
    (FINDING_CODES as readonly string[]).includes(code);

export const CHECK_FIELDS = [
    'dcid',
    'population_type',
    'measured_property',
    'stat_type',
    'measurement_qualifier',
    'measurement_denominator',
    'constraint_properties',
    'observation_properties',
] as const;

export type CheckField = (typeof CHECK_FIELDS)[number];

export const isCheckField = (field: string): field is CheckField =>
    (CHECK_FIELDS as readonly string[]).includes(field);

export type FindingValue = CheckConstraintValue | string[];

export type SchemaFinding = {
    row: number;
    field: string;
    property: string | null;
    /** `property` when the finding judges the property itself. Anything else reads as `value`. */
    subject: string;
    /** The property dcid when `subject` is `property`. */
    value: FindingValue;
    served: FindingValue;
    code: string;
    /** `error` or `warning`. Any other value reads as a warning. */
    severity: string;
};

/** When `rows_checked` is less than the rows sent, the caller resumes at `rows_checked`. */
export type SchemaCheckResponse = {
    generation: string | null;
    rows_checked: number;
    findings: SchemaFinding[];
};

/** Thrown by every guard here, naming the first member out of shape. */
export class WireShapeError extends Error {
    override name = 'WireShapeError';
}

type Check = (value: unknown, path: string) => void;

const fail = (path: string, expected: string): never => {
    throw new WireShapeError(`${path}: expected ${expected}`);
};

const str: Check = (value, path) => {
    if (typeof value !== 'string') fail(path, 'a string');
};

const num: Check = (value, path) => {
    if (typeof value !== 'number' || !Number.isFinite(value)) fail(path, 'a number');
};

const bool: Check = (value, path) => {
    if (typeof value !== 'boolean') fail(path, 'a boolean');
};

const nullable =
    (check: Check): Check =>
    (value, path) => {
        if (value !== null) check(value, path);
    };

const oneOf =
    (allowed: readonly string[]): Check =>
    (value, path) => {
        if (typeof value !== 'string' || !allowed.includes(value)) {
            fail(path, `one of ${allowed.join(', ')}`);
        }
    };

const list =
    (item: Check): Check =>
    (value, path) => {
        if (!Array.isArray(value)) return fail(path, 'a list');
        for (let at = 0; at < value.length; at += 1) item(value[at], `${path}[${at}]`);
    };

const obj =
    (members: Record<string, Check>, optional: Record<string, Check> = {}): Check =>
    (value, path) => {
        const record = asRecord(value);
        if (!record) return fail(path, 'an object');
        for (const [key, check] of Object.entries(members)) {
            if (!(key in record)) fail(`${path}.${key}`, 'a member');
            check(record[key], `${path}.${key}`);
        }
        for (const [key, check] of Object.entries(optional)) {
            if (key in record) check(record[key], `${path}.${key}`);
        }
    };

const strList = list(str);

const openValue: Check = (value, path) => {
    const record = asRecord(value);
    const keys = record ? Object.keys(record) : [];
    const [key] = keys;
    if (keys.length !== 1 || (key !== 'ref' && key !== 'value')) {
        return fail(path, 'an object with exactly one of ref and value');
    }
    str(record?.[key], `${path}.${key}`);
};

const openValues = list(openValue);

const openMap: Check = (value, path) => {
    const record = asRecord(value);
    if (!record) return fail(path, 'an object');
    for (const [property, values] of Object.entries(record))
        openValues(values, `${path}.${property}`);
};

const schemaNode = obj({
    ref: str,
    label: nullable(str),
    description: nullable(str),
    types: strList,
    alternate_name: strList,
    sub_class_of: strList,
    sub_property_of: strList,
    specialization_of: strList,
    domain_includes: strList,
    range_includes: strList,
    classification_code: strList,
    provenances: strList,
    declared_by: nullable(str),
    instances: nullable(obj({ refs: strList, complete: bool })),
    other_properties: openMap,
});

const schemaDocument = obj({
    generation: nullable(str),
    nodes: list(schemaNode),
});

const schemaNodeView = obj({
    generation: nullable(str),
    centre: schemaNode,
    nodes: list(schemaNode),
    capped: list(obj({ ref: str, property: str })),
});

const schemaTerms = obj({
    generation: nullable(str),
    terms: list(
        obj({
            ref: str,
            label: nullable(str),
            types: list(oneOf(['Class', 'Property'])),
            provenances: strList,
            declared_by: nullable(str),
        }),
    ),
});

const schemaUsage = obj(
    {
        provenances: list(
            obj({
                ref: str,
                label: nullable(str),
                description: nullable(str),
                stat_var_count: num,
                patterns: list(
                    obj(
                        {
                            population_type: nullable(str),
                            measured_property: str,
                            stat_type: nullable(str),
                            measurement_qualifier: nullable(str),
                            measurement_denominator: nullable(str),
                            constraint_properties: strList,
                            observation_properties: strList,
                            stat_var_count: num,
                            examples: strList,
                        },
                        { measurement_denominator_unresolved: bool },
                    ),
                ),
                constraint_values: list(
                    obj({
                        property: str,
                        values: list(obj({ value: str, stat_var_count: num })),
                    }),
                ),
                facets: obj({
                    units: strList,
                    scaling_factors: strList,
                    measurement_methods: strList,
                    observation_periods: strList,
                    currencies: strList,
                }),
            }),
        ),
    },
    { terms: list(obj({ ref: str, label: nullable(str), types: strList })) },
);

const findingValue: Check = (value, path) => {
    if (Array.isArray(value)) return strList(value, path);
    if (value !== null && !['string', 'number', 'boolean'].includes(typeof value)) {
        fail(path, 'a string, number, boolean, null or list of strings');
    }
};

const index: Check = (value, path) => {
    if (!Number.isInteger(value) || (value as number) < 0) fail(path, 'a whole number');
};

const schemaCheckResponse = obj({
    generation: nullable(str),
    rows_checked: index,
    findings: list(
        obj({
            row: index,
            field: str,
            property: nullable(str),
            subject: str,
            value: findingValue,
            served: findingValue,
            code: str,
            severity: str,
        }),
    ),
});

const onePerRef = (entries: readonly { readonly ref: string }[], path: string): void => {
    const seen = new Set<string>();
    for (const [at, { ref }] of entries.entries()) {
        if (seen.has(ref)) {
            throw new WireShapeError(`${path}[${at}].ref: ${ref} is listed twice`);
        }
        seen.add(ref);
    }
};

const graphSearch = obj({
    query: str,
    hits: list(
        obj({
            ref: str,
            label: nullable(str),
            types: strList,
            declared_by: nullable(str),
            via: oneOf(['dcid', 'name', 'indicator']),
        }),
    ),
    unavailable: list(oneOf(['dcid', 'names', 'dfo', 'base', 'un_system', 'labels'])),
});

// Each guard runs its checks, then narrows. The checks make the cast true.

export const readSchema = (body: unknown): SchemaDocument => {
    schemaDocument(body, 'schema');
    const document = body as SchemaDocument;
    onePerRef(document.nodes, 'schema.nodes');
    return document;
};

export const readTerms = (body: unknown): SchemaTerms => {
    schemaTerms(body, 'terms');
    const document = body as SchemaTerms;
    onePerRef(document.terms, 'terms.terms');
    return document;
};

export const readUnTerms = (body: unknown): SchemaTerms => {
    const document = readTerms(body);
    return {
        ...document,
        terms: document.terms.filter((term) => term.declared_by === 'un_system'),
    };
};

export const readUsage = (body: unknown): SchemaUsage => {
    schemaUsage(body, 'usage');
    const document = body as SchemaUsage;
    onePerRef(document.provenances, 'usage.provenances');
    if (document.terms) onePerRef(document.terms, 'usage.terms');
    return document;
};

export const readGraphSearch = (body: unknown): GraphSearch => {
    graphSearch(body, 'search');
    return body as GraphSearch;
};

export const readNodeView = (body: unknown): SchemaNodeView => {
    schemaNodeView(body, 'node');
    const view = body as SchemaNodeView;
    onePerRef(view.nodes, 'node.nodes');
    return view;
};

export const readCheckResponse = (body: unknown): SchemaCheckResponse => {
    schemaCheckResponse(body, 'check');
    return body as SchemaCheckResponse;
};
