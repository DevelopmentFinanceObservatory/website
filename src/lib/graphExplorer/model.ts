/**
 * The knowledge-graph model as one immutable index over a schema document and one or more usage
 * documents. Nodes merge only into a model built for one centre (`nodeView.ts`).
 *
 * A Class that descends from `Enumeration` and lists its instances is a `valueList`. Whether a node
 * offers a value list is a separate fact: a `class` such as `Grouping` or `CurrencyUnit` keeps its
 * class picture and offers its list too.
 */
import {
    isDeclarer,
    type Declarer,
    type OpenValue,
    type SchemaDocument,
    type SchemaNode,
    type SchemaPattern,
    type ProvenanceUsage,
    type SchemaUsage,
    type SchemaTerm,
    type UsageTerm,
} from './wire.ts';
import type { OriginSwitch } from './explore.ts';
import { firstMatches, LIST_CEILING, type Matches } from './lists.ts';

export type Kind = 'class' | 'valueList' | 'property' | 'value';

export const KIND_WORDS: Readonly<Record<Kind | 'dataset', string>> = {
    class: 'Kind of thing',
    valueList: 'Value list',
    property: 'Property',
    value: 'Value',
    dataset: 'Dataset',
};

const DECLARER_WORDS: Readonly<Record<Declarer, string>> = {
    dfo: 'DFO',
    base: 'base Data Commons',
    un_system: 'UN System Data Commons',
};

/** An origin this page has no words for reads as "another origin". */
export const declarerWords = (declaredBy: string | null): string | null => {
    if (declaredBy === null) return null;
    return isDeclarer(declaredBy) ? DECLARER_WORDS[declaredBy] : 'another origin';
};

export const declarerPlace = (declaredBy: string | null): string => {
    if (declaredBy === 'un_system') return 'in the UN System Data Commons';
    const words = declarerWords(declaredBy);
    return words === null ? 'on the graph' : `in ${words}`;
};

/** A value no value list has, such as `country/USA`, reads as its types' labels. */
export const kindWords = (
    model: Pick<Model, 'hasValueList' | 'label'>,
    kind: Kind | 'dataset',
    types: readonly string[],
): string => {
    if (kind !== 'value' || types.length === 0 || types.some((type) => model.hasValueList(type))) {
        return KIND_WORDS[kind];
    }
    return types.map((type) => model.label(type)).join(', ');
};

export const kindOfTerm = (term: Pick<SchemaTerm, 'types'>): 'class' | 'property' =>
    term.types.includes('Class') ? 'class' : 'property';

/** `measured` is a measured property, `between` an observation property, `split` a constraint. */
export type Role = 'measured' | 'between' | 'split';

export type Group = Role | 'unused';

export const ROLES: readonly Role[] = ['measured', 'between', 'split'];
export const GROUPS: readonly Group[] = [...ROLES, 'unused'];

export type DatasetCount = { readonly dataset: string; readonly count: number };

export type Usage = { readonly byDataset: readonly DatasetCount[]; readonly total: number };

export type ClassCount = { readonly classId: string; readonly count: number };

export type MemberTree = { readonly id: string; readonly children: readonly MemberTree[] };

/** `complete` is false when the graph has more members, so `of` counts the listed ones only. */
export type ValuesUsed = {
    readonly used: number;
    readonly of: number;
    readonly complete: boolean;
};

export type PropertyValues = {
    readonly lists: readonly string[];
    /** Each once, by classification code then label. */
    readonly members: readonly string[];
    /** False when a list is partial, or a range class such as `Country` lists no instances. */
    readonly complete: boolean;
};

export type DatasetMembers = { readonly dataset: string; readonly values: ValuesUsed };

export type ClassProperty = {
    readonly id: string;
    /** Null when the class's `domain_includes` names the property or no ancestor's does. */
    readonly inheritedFrom: string | null;
    readonly declared: boolean;
    readonly roles: readonly Role[];
};

export type ClassProperties = {
    readonly all: readonly ClassProperty[];
    readonly groups: Readonly<Record<Group, readonly ClassProperty[]>>;
};

export type PopulationTypeUse = {
    readonly classId: string;
    readonly datasets: number;
    readonly statVars: number;
};

export type DatasetSplit = { readonly property: string; readonly values: ValuesUsed | null };

export type DatasetView = {
    readonly id: string;
    readonly label: string;
    readonly description: string | null;
    readonly statVarCount: number;
    readonly patterns: readonly SchemaPattern[];
    /** Each list is ordered by the StatVars that use the entry in this dataset, largest first. */
    readonly populationTypes: readonly string[];
    readonly measured: readonly string[];
    readonly between: readonly string[];
    readonly splits: readonly DatasetSplit[];
};

export type ListScope = { readonly kind: 'class'; readonly id: string } | { readonly kind: 'dfo' };

/** None chosen, one, or every dataset as a column. */
export type DatasetFilter =
    | { readonly kind: 'none' }
    | { readonly kind: 'dataset'; readonly id: string }
    | { readonly kind: 'all' };

export type ScopedRow = {
    readonly id: string;
    readonly roles: readonly Role[];
    readonly inheritedFrom: string | null;
    readonly usedWith: readonly ClassCount[];
    readonly domain: readonly string[];
    readonly valueList: PropertyValues | null;
    readonly usage: Usage;
    readonly counts: readonly number[];
    /** True when one dataset is chosen and none of its StatVars use the property. */
    readonly dimmed: boolean;
    readonly values: ValuesUsed | null;
};

export type ScopedList = {
    readonly scope: ListScope;
    readonly filter: DatasetFilter;
    readonly columns: readonly string[];
    readonly total: number;
    readonly groups: Readonly<Record<Group, readonly ScopedRow[]>>;
};

export type LensEntry = {
    readonly id: string;
    readonly count: number;
    readonly used: boolean;
    readonly members: ValuesUsed | null;
};

export type Model = {
    readonly generation: string | null;
    readonly nodes: readonly SchemaNode[];
    readonly datasets: readonly ProvenanceUsage[];
    readonly usageDocuments: readonly SchemaUsage[];
    node(id: string): SchemaNode | undefined;
    dataset(id: string): ProvenanceUsage | undefined;
    /** A node an outside usage document's patterns name, which `nodes` can lack. */
    term(id: string): UsageTerm | undefined;
    kind(id: string): Kind | undefined;
    hasValueList(id: string): boolean;
    /** The first there is: node name, `datasetName`, name in a usage document, dcid. */
    label(id: string): string;
    /** `sub_class_of`, `sub_property_of` and `specialization_of`. */
    broader(id: string): readonly string[];
    /** Nodes whose broader terms include `id`, by label. */
    narrower(id: string): readonly string[];
    ancestors(id: string): readonly string[];
    /** The value list a value is a member of, or undefined. */
    valueListOf(id: string): string | undefined;
    valueListOfProperty(id: string): PropertyValues | undefined;
    members(listId: string): readonly string[];
    /** False when the graph has members of the value list that `members` leaves out. */
    membersComplete(listId: string): boolean;
    memberTree(listId: string): readonly MemberTree[];
    propertiesWithDomain(classId: string): readonly string[];
    propertiesWithRange(id: string): readonly string[];
    usage(id: string): Usage;
    usageIn(id: string, datasetId: string): number;
    /** Over every dataset, or over one. Empty when no pattern uses it. */
    roles(id: string, datasetId?: string): readonly Role[];
    usedWith(id: string): readonly ClassCount[];
    populationTypes(): readonly PopulationTypeUse[];
    /** Whatever the node's kind: a UN series is a `value` that StatVars are about. */
    isPopulationType(id: string): boolean;
    propertiesOf(classId: string): ClassProperties;
    byUse(ids: Iterable<string>): readonly string[];
    dfoProperties(): readonly string[];
    datasetView(id: string): DatasetView | undefined;
    valuesUsed(datasetId: string, propertyId: string): ValuesUsed | null;
    scopedList(scope: ListScope, filter: DatasetFilter): ScopedList;
    lens(datasetId: string, ids: Iterable<string>): readonly LensEntry[];
    memberUse(listId: string): readonly DatasetMembers[];
};

const EMPTY: readonly string[] = Object.freeze([]);
const NO_USAGE: Usage = Object.freeze({ byDataset: Object.freeze([]), total: 0 });

const listsInstances = (node: SchemaNode): boolean =>
    node.types.includes('Class') && node.instances !== null;

const fnv1a = (text: string, seed: number): string => {
    let hash = seed;
    for (let at = 0; at < text.length; at += 1) {
        hash = Math.imul(hash ^ text.charCodeAt(at), 0x01000193);
    }
    return (hash >>> 0).toString(16).padStart(8, '0');
};

/** A React key. It leaves out the count, the examples and the position, which change with usage. */
export const patternId = (pattern: SchemaPattern): string => {
    const defining = JSON.stringify([
        pattern.population_type,
        pattern.measured_property,
        pattern.stat_type,
        pattern.measurement_qualifier,
        pattern.measurement_denominator,
        pattern.measurement_denominator_unresolved ?? false,
        [...pattern.constraint_properties].sort(),
        [...pattern.observation_properties].sort(),
    ]);
    return fnv1a(defining, 0x811c9dc5) + fnv1a(defining, 0x9747b28c);
};

const patternIds = (pattern: SchemaPattern): Set<string> => {
    const ids = [
        pattern.population_type,
        pattern.measured_property,
        pattern.stat_type,
        pattern.measurement_qualifier,
        pattern.measurement_denominator,
        ...pattern.constraint_properties,
        ...pattern.observation_properties,
    ];
    return new Set(ids.filter((id): id is string => id !== null));
};

const patternRoles = (pattern: SchemaPattern): [string, Role][] => [
    [pattern.measured_property, 'measured'],
    ...pattern.observation_properties.map((id): [string, Role] => [id, 'between']),
    ...pattern.constraint_properties.map((id): [string, Role] => [id, 'split']),
];

const orderRoles = (roles: Iterable<Role>): readonly Role[] => {
    const held = new Set(roles);
    return Object.freeze(ROLES.filter((role) => held.has(role)));
};

const push = <TKey, TValue>(map: Map<TKey, TValue[]>, key: TKey, value: TValue) => {
    const entries = map.get(key);
    if (entries) entries.push(value);
    else map.set(key, [value]);
};

const groupBy = <TItem extends { readonly roles: readonly Role[] }>(
    items: readonly TItem[],
): Readonly<Record<Group, readonly TItem[]>> => {
    const groups: Record<Group, TItem[]> = { measured: [], between: [], split: [], unused: [] };
    for (const item of items) groups[item.roles[0] ?? 'unused'].push(item);
    for (const group of GROUPS) Object.freeze(groups[group]);
    return Object.freeze(groups);
};

/** "IDSCreditor" reads "IDS Creditor". */
const CAMEL_BREAKS = /(?<=[a-z])(?=[A-Z])|(?<=[A-Z])(?=[A-Z][a-z])/g;

export const datasetName = (dataset: Pick<ProvenanceUsage, 'ref' | 'label'>): string =>
    dataset.label ?? (dataset.ref.split('/').at(-1) ?? dataset.ref).replace(CAMEL_BREAKS, ' ');

const distinct = (ids: readonly string[]): string[] => [...new Set(ids)];

const distinctLists = (node: SchemaNode): SchemaNode => ({
    ...node,
    types: distinct(node.types),
    alternate_name: distinct(node.alternate_name),
    sub_class_of: distinct(node.sub_class_of),
    sub_property_of: distinct(node.sub_property_of),
    specialization_of: distinct(node.specialization_of),
    domain_includes: distinct(node.domain_includes),
    range_includes: distinct(node.range_includes),
    classification_code: distinct(node.classification_code),
    provenances: distinct(node.provenances),
    instances: node.instances && {
        ...node.instances,
        refs: distinct(node.instances.refs),
    },
});

type DatasetPattern = { readonly dataset: string; readonly pattern: SchemaPattern };

/** Shared by every model built over the same usage documents, since no node changes it. */
type UsageIndex = {
    readonly documents: readonly SchemaUsage[];
    readonly datasets: readonly ProvenanceUsage[];
    readonly datasetById: ReadonlyMap<string, ProvenanceUsage>;
    readonly termById: ReadonlyMap<string, UsageTerm>;
    readonly counts: ReadonlyMap<string, ReadonlyMap<string, number>>;
    readonly roleIndex: ReadonlyMap<string, ReadonlyMap<string, ReadonlySet<Role>>>;
    readonly patterns: readonly DatasetPattern[];
    readonly constraintValues: ReadonlyMap<string, ReadonlyMap<string, readonly string[]>>;
    readonly usedWithCounts: ReadonlyMap<string, ReadonlyMap<string, number>>;
    readonly populationDatasets: ReadonlyMap<string, ReadonlySet<string>>;
    readonly populationStatVars: ReadonlyMap<string, number>;
};

/** A dataset or term that two usage documents list counts once, as the first lists it. */
const indexUsage = (documents: readonly SchemaUsage[]): UsageIndex => {
    const datasetById = new Map<string, ProvenanceUsage>();
    const termById = new Map<string, UsageTerm>();
    for (const document of documents) {
        for (const dataset of document.provenances) {
            if (!datasetById.has(dataset.ref)) datasetById.set(dataset.ref, dataset);
        }
        for (const term of document.terms ?? []) {
            if (!termById.has(term.ref)) termById.set(term.ref, term);
        }
    }
    const datasets = Object.freeze([...datasetById.values()]);

    const counts = new Map<string, Map<string, number>>();
    const roleIndex = new Map<string, Map<string, Set<Role>>>();
    const patterns: DatasetPattern[] = [];
    const constraintValues = new Map<string, Map<string, readonly string[]>>();

    const add = (id: string, dataset: string, count: number, combine: 'sum' | 'max') => {
        const perDataset = counts.get(id) ?? new Map<string, number>();
        const held = perDataset.get(dataset) ?? 0;
        perDataset.set(dataset, combine === 'sum' ? held + count : Math.max(held, count));
        counts.set(id, perDataset);
    };

    for (const dataset of datasets) {
        for (const pattern of dataset.patterns) {
            patterns.push({ dataset: dataset.ref, pattern });
            for (const id of patternIds(pattern)) {
                add(id, dataset.ref, pattern.stat_var_count, 'sum');
            }
            for (const [id, role] of patternRoles(pattern)) {
                const perDataset = roleIndex.get(id) ?? new Map<string, Set<Role>>();
                perDataset.set(dataset.ref, (perDataset.get(dataset.ref) ?? new Set()).add(role));
                roleIndex.set(id, perDataset);
            }
        }
        const values = new Map<string, readonly string[]>();
        for (const constraint of dataset.constraint_values) {
            values.set(
                constraint.property,
                Object.freeze(constraint.values.map((value) => value.value)),
            );
            // A value can also sit in a pattern field. The larger count stands, so no StatVar
            // counts twice.
            for (const value of constraint.values) {
                add(value.value, dataset.ref, value.stat_var_count, 'max');
            }
        }
        constraintValues.set(dataset.ref, values);
    }

    const usedWithCounts = new Map<string, Map<string, number>>();
    const populationDatasets = new Map<string, Set<string>>();
    const populationStatVars = new Map<string, number>();
    for (const { dataset, pattern } of patterns) {
        const classId = pattern.population_type;
        if (classId === null) continue;
        for (const property of new Set(patternRoles(pattern).map(([id]) => id))) {
            const totals = usedWithCounts.get(property) ?? new Map<string, number>();
            totals.set(classId, (totals.get(classId) ?? 0) + pattern.stat_var_count);
            usedWithCounts.set(property, totals);
        }
        populationDatasets.set(
            classId,
            (populationDatasets.get(classId) ?? new Set()).add(dataset),
        );
        populationStatVars.set(
            classId,
            (populationStatVars.get(classId) ?? 0) + pattern.stat_var_count,
        );
    }

    return {
        documents: Object.freeze([...documents]),
        datasets,
        datasetById,
        termById,
        counts,
        roleIndex,
        patterns: Object.freeze(patterns),
        constraintValues,
        usedWithCounts,
        populationDatasets,
        populationStatVars,
    };
};

const usageIndexes = new WeakMap<Model, UsageIndex>();

/** Every list on a node has an id once, so no list the model answers repeats an id. */
export function buildModel(schema: SchemaDocument, ...usageDocuments: SchemaUsage[]): Model {
    return modelOver(schema, indexUsage(usageDocuments));
}

/** Shares `model`'s usage index, so its cost follows the nodes and not the usage. */
export function withNodes(model: Model, schema: SchemaDocument): Model {
    return modelOver(schema, usageIndexes.get(model) ?? indexUsage(model.usageDocuments));
}

/** Nodes `distinctLists` made, which a model built from another's nodes keeps as they are. */
const distinctNodes = new WeakSet<SchemaNode>();

const distinctNode = (node: SchemaNode): SchemaNode => {
    if (distinctNodes.has(node)) return node;
    const made = distinctLists(node);
    distinctNodes.add(made);
    return made;
};

function modelOver(schema: SchemaDocument, index: UsageIndex): Model {
    const nodes = Object.freeze(
        schema.nodes.map(distinctNode).sort((a, b) => (a.ref < b.ref ? -1 : 1)),
    );
    const byId = new Map(nodes.map((node) => [node.ref, node]));
    const {
        datasets,
        datasetById,
        termById,
        counts,
        roleIndex,
        patterns,
        constraintValues,
        usedWithCounts,
    } = index;
    const isEnumeration = (node: SchemaNode): boolean => {
        const seen = new Set<string>();
        const queue = [...node.sub_class_of];
        for (const next of queue) {
            if (next === 'Enumeration') return true;
            if (seen.has(next)) continue;
            seen.add(next);
            queue.push(...(byId.get(next)?.sub_class_of ?? []));
        }
        return false;
    };
    const kindOf = (node: SchemaNode): Kind => {
        if (node.types.includes('Class')) {
            return listsInstances(node) && isEnumeration(node) ? 'valueList' : 'class';
        }
        if (node.types.includes('Property')) return 'property';
        return 'value';
    };
    const kinds = new Map(nodes.map((node) => [node.ref, kindOf(node)]));
    const lists = new Set(nodes.filter(listsInstances).map((node) => node.ref));

    const label = (id: string): string => {
        const name = byId.get(id)?.label;
        if (name) return name;
        const dataset = datasetById.get(id);
        if (dataset) return datasetName(dataset);
        return termById.get(id)?.label ?? id;
    };
    const byLabel = (a: string, b: string): number =>
        label(a).localeCompare(label(b), 'en') || (a < b ? -1 : a > b ? 1 : 0);

    const broaderOf = new Map<string, readonly string[]>();
    const narrowerOf = new Map<string, string[]>();
    const membersOf = new Map<string, Set<string>>();
    const domainOf = new Map<string, string[]>();
    const rangeOf = new Map<string, string[]>();

    for (const node of nodes) {
        const broader = [
            ...new Set([...node.sub_class_of, ...node.sub_property_of, ...node.specialization_of]),
        ];
        broaderOf.set(node.ref, Object.freeze(broader));
        for (const id of broader) push(narrowerOf, id, node.ref);
        if (kinds.get(node.ref) === 'property') {
            for (const id of node.domain_includes) push(domainOf, id, node.ref);
            for (const id of node.range_includes) push(rangeOf, id, node.ref);
        }
        for (const id of node.instances?.refs ?? []) {
            membersOf.set(node.ref, (membersOf.get(node.ref) ?? new Set()).add(id));
        }
    }
    // A value typed by a value list belongs to it whether or not the list's instance read reached it.
    for (const node of nodes) {
        if (kinds.get(node.ref) !== 'value') continue;
        for (const type of node.types) {
            if (lists.has(type)) {
                membersOf.set(type, (membersOf.get(type) ?? new Set()).add(node.ref));
            }
        }
    }

    const byCode = (a: string, b: string): number => {
        const code = (id: string) => byId.get(id)?.classification_code[0];
        const [codeA, codeB] = [code(a), code(b)];
        if (codeA !== undefined && codeB !== undefined) {
            const order = codeA.localeCompare(codeB, 'en', { numeric: true });
            if (order) return order;
        } else if (codeA !== undefined || codeB !== undefined) {
            return codeA === undefined ? 1 : -1;
        }
        return byLabel(a, b);
    };

    const sortedIndex = (map: Map<string, string[] | Set<string>>, order = byLabel) =>
        new Map([...map].map(([key, ids]) => [key, Object.freeze([...ids].sort(order))]));
    const narrowerIndex = sortedIndex(narrowerOf);
    const membersIndex = sortedIndex(membersOf, byCode);
    const domainIndex = sortedIndex(domainOf);
    const rangeIndex = sortedIndex(rangeOf);

    const valueListOf = (id: string): string | undefined =>
        byId.get(id)?.types.find((type) => lists.has(type));
    const propertyValues = new Map<string, PropertyValues | undefined>();
    const valueListOfProperty = (id: string): PropertyValues | undefined => {
        if (propertyValues.has(id)) return propertyValues.get(id);
        const ranges = byId.get(id)?.range_includes ?? [];
        const listed = ranges.filter((range) => lists.has(range));
        const values =
            listed.length === 0
                ? undefined
                : Object.freeze({
                      lists: Object.freeze(listed),
                      members: Object.freeze(
                          [
                              ...new Set(listed.flatMap((list) => membersIndex.get(list) ?? EMPTY)),
                          ].sort(byCode),
                      ),
                      complete:
                          listed.length === ranges.length &&
                          listed.every((list) => byId.get(list)?.instances?.complete ?? true),
                  });
        propertyValues.set(id, values);
        return values;
    };

    // Both walks append to the array they iterate, and for...of reaches the appended entries.
    const ancestors = (id: string): readonly string[] => {
        const seen = new Set<string>();
        const queue = [...(broaderOf.get(id) ?? EMPTY)];
        for (const next of queue) {
            if (next === id || seen.has(next)) continue;
            seen.add(next);
            queue.push(...(broaderOf.get(next) ?? EMPTY));
        }
        return Object.freeze([...seen]);
    };

    const descendants = (id: string): Set<string> => {
        const seen = new Set([id]);
        const queue = [id];
        for (const next of queue) {
            for (const child of narrowerIndex.get(next) ?? EMPTY) {
                if (!seen.has(child)) {
                    seen.add(child);
                    queue.push(child);
                }
            }
        }
        return seen;
    };

    /** A member whose parents lead back to it is a root, so a cycle cannot hide its members. */
    const memberTree = (listId: string): readonly MemberTree[] => {
        const members = membersIndex.get(listId) ?? EMPTY;
        const inList = new Set(members);
        const parentsOf = (id: string): string[] =>
            (byId.get(id)?.specialization_of ?? []).filter((parent) => inList.has(parent));
        const leadsTo = (from: string, target: string): boolean => {
            const seen = new Set<string>();
            const queue = [from];
            for (const next of queue) {
                if (next === target) return true;
                if (seen.has(next)) continue;
                seen.add(next);
                queue.push(...parentsOf(next));
            }
            return false;
        };
        const children = new Map<string, string[]>();
        const roots: string[] = [];
        for (const id of members) {
            const parent = parentsOf(id).find((candidate) => !leadsTo(candidate, id));
            if (parent === undefined) roots.push(id);
            else push(children, parent, id);
        }
        const build = (id: string): MemberTree =>
            Object.freeze({
                id,
                children: Object.freeze((children.get(id) ?? []).map(build)),
            });
        return Object.freeze(roots.map(build));
    };

    const usageCache = new Map<string, Usage>();
    const usage = (id: string): Usage => {
        const cached = usageCache.get(id);
        if (cached) return cached;
        const perDataset = counts.get(id);
        if (!perDataset) return NO_USAGE;
        const byDataset = [...perDataset]
            .map(([dataset, count]) => Object.freeze({ dataset, count }))
            .sort((a, b) => b.count - a.count || byLabel(a.dataset, b.dataset));
        const result = Object.freeze({
            byDataset: Object.freeze(byDataset),
            total: byDataset.reduce((sum, entry) => sum + entry.count, 0),
        });
        usageCache.set(id, result);
        return result;
    };
    const usageIn = (id: string, datasetId: string): number => counts.get(id)?.get(datasetId) ?? 0;

    const roles = (id: string, datasetId?: string): readonly Role[] => {
        const perDataset = roleIndex.get(id);
        if (!perDataset) return orderRoles([]);
        if (datasetId !== undefined) return orderRoles(perDataset.get(datasetId) ?? []);
        return orderRoles([...perDataset.values()].flatMap((held) => [...held]));
    };

    const usedWithCache = new Map<string, readonly ClassCount[]>();
    const usedWith = (id: string): readonly ClassCount[] => {
        const cached = usedWithCache.get(id);
        if (cached) return cached;
        const result = Object.freeze(
            [...(usedWithCounts.get(id) ?? [])]
                .map(([classId, count]) => Object.freeze({ classId, count }))
                .sort((a, b) => b.count - a.count || byLabel(a.classId, b.classId)),
        );
        usedWithCache.set(id, result);
        return result;
    };

    let populationTypeList: readonly PopulationTypeUse[] | undefined;
    const populationTypes = (): readonly PopulationTypeUse[] =>
        (populationTypeList ??= Object.freeze(
            [...index.populationDatasets]
                .map(([classId, using]) =>
                    Object.freeze({
                        classId,
                        datasets: using.size,
                        statVars: index.populationStatVars.get(classId) ?? 0,
                    }),
                )
                .sort(
                    (a, b) =>
                        b.datasets - a.datasets ||
                        b.statVars - a.statVars ||
                        byLabel(a.classId, b.classId),
                ),
        ));

    const moreUsed = (a: string, b: string): number =>
        usage(b).total - usage(a).total || byLabel(a, b);

    const byUse = (ids: Iterable<string>): readonly string[] =>
        Object.freeze([...new Set(ids)].sort(moreUsed));

    let dfoList: readonly string[] | undefined;
    const dfoProperties = (): readonly string[] =>
        (dfoList ??= Object.freeze(
            nodes
                .filter((node) => kinds.get(node.ref) === 'property' && node.declared_by === 'dfo')
                .map((node) => node.ref)
                .sort(moreUsed),
        ));

    const membersComplete = (listId: string): boolean =>
        byId.get(listId)?.instances?.complete ?? true;

    const propertiesOf = (classId: string): ClassProperties => {
        const own = new Set(domainIndex.get(classId) ?? EMPTY);
        const inherited = new Map<string, string>();
        for (const ancestor of ancestors(classId)) {
            for (const id of domainIndex.get(ancestor) ?? EMPTY) {
                if (!own.has(id) && !inherited.has(id)) inherited.set(id, ancestor);
            }
        }
        // Roles count patterns about the class or a narrower class.
        const about = descendants(classId);
        const used = new Map<string, Set<Role>>();
        for (const { pattern } of patterns) {
            if (pattern.population_type === null || !about.has(pattern.population_type)) continue;
            for (const [id, role] of patternRoles(pattern)) {
                used.set(id, (used.get(id) ?? new Set()).add(role));
            }
        }
        const ids = [...new Set([...own, ...inherited.keys(), ...used.keys()])].sort(moreUsed);
        const all = Object.freeze(
            ids.map((id) =>
                Object.freeze({
                    id,
                    inheritedFrom: inherited.get(id) ?? null,
                    declared: own.has(id) || inherited.has(id),
                    roles: orderRoles(used.get(id) ?? []),
                }),
            ),
        );
        return Object.freeze({ all, groups: groupBy(all) });
    };

    const valuesUsed = (datasetId: string, propertyId: string): ValuesUsed | null => {
        const list = valueListOfProperty(propertyId);
        const values = constraintValues.get(datasetId)?.get(propertyId);
        if (list === undefined || values === undefined) return null;
        const inList = new Set(list.members);
        return Object.freeze({
            used: values.filter((value) => inList.has(value)).length,
            of: list.members.length,
            complete: list.complete,
        });
    };

    const datasetView = (id: string): DatasetView | undefined => {
        const dataset = datasetById.get(id);
        if (!dataset) return undefined;
        const counted = new Map<Group | 'population', Map<string, number>>();
        const tally = (key: Group | 'population', property: string, count: number) => {
            const totals = counted.get(key) ?? new Map<string, number>();
            totals.set(property, (totals.get(property) ?? 0) + count);
            counted.set(key, totals);
        };
        for (const pattern of dataset.patterns) {
            if (pattern.population_type !== null) {
                tally('population', pattern.population_type, pattern.stat_var_count);
            }
            for (const [property, role] of patternRoles(pattern)) {
                tally(role, property, pattern.stat_var_count);
            }
        }
        const ordered = (key: Group | 'population'): readonly string[] =>
            Object.freeze(
                [...(counted.get(key) ?? [])]
                    .sort((a, b) => b[1] - a[1] || byLabel(a[0], b[0]))
                    .map(([property]) => property),
            );
        return Object.freeze({
            id,
            label: label(id),
            description: dataset.description,
            statVarCount: dataset.stat_var_count,
            patterns: dataset.patterns,
            populationTypes: ordered('population'),
            measured: ordered('measured'),
            between: ordered('between'),
            splits: Object.freeze(
                ordered('split').map((property) =>
                    Object.freeze({ property, values: valuesUsed(id, property) }),
                ),
            ),
        });
    };

    const scopedList = (scope: ListScope, filter: DatasetFilter): ScopedList => {
        const entries: { id: string; roles: readonly Role[]; inheritedFrom: string | null }[] =
            scope.kind === 'class'
                ? [...propertiesOf(scope.id).all]
                : dfoProperties().map((id) => ({
                      id,
                      roles: roles(id),
                      inheritedFrom: null,
                  }));
        const columns = Object.freeze(
            filter.kind === 'dataset'
                ? [filter.id]
                : filter.kind === 'all'
                  ? datasets.map((dataset) => dataset.ref)
                  : [],
        );
        const rows = entries.map((entry): ScopedRow => {
            const counted = columns.map((dataset) => usageIn(entry.id, dataset));
            return Object.freeze({
                id: entry.id,
                roles: entry.roles,
                inheritedFrom: entry.inheritedFrom,
                usedWith: usedWith(entry.id),
                domain: byId.get(entry.id)?.domain_includes ?? EMPTY,
                valueList: valueListOfProperty(entry.id) ?? null,
                usage: usage(entry.id),
                counts: Object.freeze(counted),
                dimmed: filter.kind === 'dataset' && counted[0] === 0,
                values: filter.kind === 'dataset' ? valuesUsed(filter.id, entry.id) : null,
            });
        });
        return Object.freeze({
            scope,
            filter,
            columns,
            total: rows.length,
            groups: groupBy(rows),
        });
    };

    const membersUsed = (listId: string, datasetId: string): ValuesUsed => {
        const listed = membersIndex.get(listId) ?? EMPTY;
        return Object.freeze({
            used: listed.filter((member) => usageIn(member, datasetId) > 0).length,
            of: listed.length,
            complete: membersComplete(listId),
        });
    };

    const memberUse = (listId: string): readonly DatasetMembers[] =>
        Object.freeze(
            datasets
                .map(({ ref }) => Object.freeze({ dataset: ref, values: membersUsed(listId, ref) }))
                .filter(({ values }) => values.used > 0)
                .sort((a, b) => b.values.used - a.values.used || byLabel(a.dataset, b.dataset)),
        );

    const lens = (datasetId: string, ids: Iterable<string>): readonly LensEntry[] =>
        Object.freeze(
            [...ids].map((id) => {
                const count = usageIn(id, datasetId);
                const members = lists.has(id) ? membersUsed(id, datasetId) : null;
                return Object.freeze({
                    id,
                    count,
                    used: count > 0 || (members?.used ?? 0) > 0,
                    members,
                });
            }),
        );

    const model: Model = Object.freeze({
        generation: schema.generation,
        nodes,
        datasets,
        usageDocuments: index.documents,
        node: (id: string) => byId.get(id),
        dataset: (id: string) => datasetById.get(id),
        term: (id: string) => termById.get(id),
        kind: (id: string) => kinds.get(id),
        hasValueList: (id: string) => lists.has(id),
        label,
        broader: (id: string) => broaderOf.get(id) ?? EMPTY,
        narrower: (id: string) => narrowerIndex.get(id) ?? EMPTY,
        ancestors,
        valueListOf,
        valueListOfProperty,
        members: (listId: string) => membersIndex.get(listId) ?? EMPTY,
        membersComplete,
        memberTree,
        propertiesWithDomain: (classId: string) => domainIndex.get(classId) ?? EMPTY,
        propertiesWithRange: (id: string) => rangeIndex.get(id) ?? EMPTY,
        usage,
        usageIn,
        roles,
        usedWith,
        populationTypes,
        isPopulationType: (id: string) => index.populationDatasets.has(id),
        propertiesOf,
        byUse,
        dfoProperties,
        datasetView,
        valuesUsed,
        scopedList,
        lens,
        memberUse,
    });
    usageIndexes.set(model, index);
    return model;
}

export type UsageDocuments = {
    readonly dfo: SchemaUsage;
    readonly base?: SchemaUsage;
    readonly un?: SchemaUsage;
};

export type ExploreModels = {
    /** DFO usage and the outside usage whose origin switch is on. */
    readonly scoped: Model;
    /** All usage loaded, so a centred term's view shows every model's use of it. */
    readonly full: Model;
};

const NOT_LOADED = Object.freeze({});

const models = new WeakMap<
    SchemaDocument,
    WeakMap<SchemaUsage, WeakMap<object, WeakMap<object, Model>>>
>();

const entryOf = <TKey extends object, TValue>(
    map: WeakMap<TKey, TValue>,
    key: TKey,
    create: () => TValue,
): TValue => {
    const held = map.get(key);
    if (held !== undefined) return held;
    const value = create();
    map.set(key, value);
    return value;
};

/** Built once per set of documents, so a switch toggle keeps the model and its caches. */
const modelOf = (schema: SchemaDocument, usage: UsageDocuments): Model => {
    const byDfo = entryOf(models, schema, () => new WeakMap());
    const byBase = entryOf(byDfo, usage.dfo, () => new WeakMap());
    const byUn = entryOf(byBase, usage.base ?? NOT_LOADED, () => new WeakMap());
    return entryOf(byUn, usage.un ?? NOT_LOADED, () =>
        buildModel(
            schema,
            usage.dfo,
            ...[usage.base, usage.un].filter((document) => document !== undefined),
        ),
    );
};

/** The scoped model keeps its identity while a document whose switch is off arrives. */
export function buildModels(
    schema: SchemaDocument,
    usage: UsageDocuments,
    switches: Readonly<Record<OriginSwitch, boolean>>,
): ExploreModels {
    return Object.freeze({
        scoped: modelOf(schema, {
            dfo: usage.dfo,
            base: switches.base ? usage.base : undefined,
            un: switches.un ? usage.un : undefined,
        }),
        full: modelOf(schema, usage),
    });
}

export const openValueText = (value: OpenValue): string =>
    'ref' in value ? value.ref : value.value;

export const openLiterals = (node: SchemaNode | undefined): string[] =>
    Object.values(node?.other_properties ?? {}).flatMap((values) =>
        values.flatMap((value) => ('value' in value ? [value.value] : [])),
    );

const heldReferenceLabels = (model: Model, node: SchemaNode | undefined): string[] =>
    Object.values(node?.other_properties ?? {}).flatMap((values) =>
        values.flatMap((value) =>
            'ref' in value && (model.node(value.ref) || model.dataset(value.ref))
                ? [model.label(value.ref)]
                : [],
        ),
    );

export const openNames = (node: SchemaNode): string[] =>
    Object.entries(node.other_properties).flatMap(([property, values]) => [
        property,
        ...values.map(openValueText),
    ]);

export const memberFields = (model: Model, members: readonly string[]): readonly string[] =>
    [
        ...new Set(members.flatMap((id) => Object.keys(model.node(id)?.other_properties ?? {}))),
    ].sort();

export const membersHaveCodes = (model: Model, members: readonly string[]): boolean =>
    members.some((id) => (model.node(id)?.classification_code.length ?? 0) > 0);

/** Without a closing parenthesis that names a type: "current (currency status)" reads "current". */
export function plainName(model: Model, id: string): string {
    const label = model.label(id);
    for (const type of model.node(id)?.types ?? []) {
        const suffix = ` (${model.label(type)})`.toLowerCase();
        if (label.length > suffix.length && label.toLowerCase().endsWith(suffix)) {
            return label.slice(0, -suffix.length);
        }
    }
    return label;
}

export type OpenColumns = {
    readonly fields: readonly string[];
    /**
     * A reference by its plain name, or its full label where two in the column share a plain name.
     */
    readonly cell: (id: string, property: string, separator?: string) => string;
};

/** The tree and the CSV both read it, so the two name a reference the same way. */
export function openColumns(model: Model, members: readonly string[]): OpenColumns {
    const fields = memberFields(model, members);
    const names = new Map<string, ReadonlyMap<string, string>>();
    for (const property of fields) {
        const refs = new Set(
            members.flatMap((id) =>
                (model.node(id)?.other_properties[property] ?? []).flatMap((value) =>
                    'ref' in value ? [value.ref] : [],
                ),
            ),
        );
        const sharing = new Map<string, number>();
        for (const ref of refs) {
            const name = plainName(model, ref);
            sharing.set(name, (sharing.get(name) ?? 0) + 1);
        }
        const text = new Map<string, string>();
        for (const ref of refs) {
            const name = plainName(model, ref);
            text.set(ref, (sharing.get(name) ?? 0) > 1 ? model.label(ref) : name);
        }
        names.set(property, text);
    }

    const cell = (id: string, property: string, separator = ';'): string =>
        (model.node(id)?.other_properties[property] ?? [])
            .map((value) =>
                'ref' in value ? (names.get(property)?.get(value.ref) ?? value.ref) : value.value,
            )
            .join(separator);

    return Object.freeze({ fields, cell });
}

/** In characters. Longer cells wrap at spaces. */
export const CELL_WIDTH_CAP = 16;

/** Ids break only after a "/" and never inside a token. */
export function cellWidth(cells: readonly string[], head: string): number {
    const longestPiece = (texts: readonly string[], split: RegExp) =>
        Math.max(0, ...texts.flatMap((text) => text.split(split).map((piece) => piece.length)));
    return Math.max(
        Math.min(Math.max(0, ...cells.map((cell) => cell.length)), CELL_WIDTH_CAP),
        longestPiece(cells, /\s+|(?<=\/)/),
        longestPiece([head], /\s+/),
    );
}

/** Matches open property literals and the labels of referenced nodes too. Empty for blank text. */
export function searchMembers(
    model: Model,
    listId: string,
    text: string,
    limit = LIST_CEILING,
): Matches<string> {
    const needle = text.trim().toLowerCase();
    if (needle === '') return { hits: [], total: 0 };
    return firstMatches(
        model.members(listId),
        (id) => {
            const node = model.node(id);
            return [
                model.label(id),
                id,
                ...(node?.classification_code ?? []),
                ...(node?.alternate_name ?? []),
                ...openLiterals(node),
                ...heldReferenceLabels(model, node),
            ].some((name) => name.toLowerCase().includes(needle));
        },
        limit,
    );
}

/** The screen and the list's CSV both read it, so they agree. Blank text keeps every row. */
export function filterScopedList(
    model: Model,
    list: ScopedList,
    text: string,
): Readonly<Record<Group, readonly ScopedRow[]>> {
    const needle = text.trim().toLowerCase();
    if (needle === '') return list.groups;
    const keep = (row: ScopedRow) =>
        model.label(row.id).toLowerCase().includes(needle) || row.id.toLowerCase().includes(needle);
    const { measured, between, split, unused } = list.groups;
    return {
        measured: measured.filter(keep),
        between: between.filter(keep),
        split: split.filter(keep),
        unused: unused.filter(keep),
    };
}
