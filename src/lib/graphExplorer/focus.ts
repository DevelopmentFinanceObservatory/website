/**
 * Broader terms go above, what the centre is used with at the left, what it connects to at the
 * right, and narrower terms below.
 */
import { count, plural } from './counts.ts';
import { outsideTerm, termOrigin, type TermSources } from './lists.ts';
import {
    declarerPlace,
    KIND_WORDS,
    kindOfTerm,
    kindWords,
    plainName,
    ROLES,
    type DatasetFilter,
    type DatasetView,
    type Kind,
    type Model,
    type Role,
    type ValuesUsed,
} from './model.ts';
import type { SchemaNode, SchemaPattern, UsageTerm } from './wire.ts';

export type Side = 'up' | 'left' | 'right' | 'down';

export type ArcProperty =
    'subClassOf' | 'subPropertyOf' | 'specializationOf' | 'typeOf' | 'rangeIncludes';

export type StatVarProperty =
    'populationType' | 'measuredProperty' | 'observationProperties' | 'constraintProperties';

/**
 * How a box's entries reach the centre on the graph.
 *
 * - `arc`: with `out` the centre is the subject ("centre subClassOf entry"), with `in` the entry
 *   is.
 * - `statVars`: StatVars are the subject of two arcs, one to the centre and one to each entry.
 *   `centre` is null on a dataset, whose StatVars the usage document lists by dataset.
 * - `valueList`: each entry (a property) `rangeIncludes` the list, and the centre (a value) is
 *   `typeOf` it.
 */
export type Via =
    | {
          readonly kind: 'arc';
          readonly properties: readonly ArcProperty[];
          readonly direction: 'out' | 'in';
      }
    | {
          readonly kind: 'statVars';
          readonly centre: readonly StatVarProperty[] | null;
          readonly entries: readonly StatVarProperty[];
          readonly statVars: number;
          readonly kinds: boolean;
          readonly kindsOnly: number;
      }
    | { readonly kind: 'valueList'; readonly list: string };

export type FocusBox = {
    readonly key: string;
    readonly side: Side;
    readonly title: string;
    readonly join: string;
    readonly via: Via;
    readonly triple: string;
    readonly note: string | null;
    readonly sentence: string;
    readonly ids: readonly string[];
    readonly more: 'list' | 'panel';
    readonly values: ReadonlyMap<string, ValuesUsed> | null;
};

/**
 * Solid for one arc, dashed through a midpoint dot for a chain. `outward` and `inward` are relative
 * to the dot.
 */
export type LinkShape =
    | { readonly dashed: false; readonly head: 'box' | 'centre' }
    | { readonly dashed: true; readonly heads: 'outward' | 'inward' | 'box' };

/**
 * One arc points from subject to object. StatVars are the subject of both their arcs, so both heads
 * point away from the dot. A value list is the object of both, so both point at it. The usage
 * document states no arc between a dataset and its StatVars, so that half has no head.
 */
export const linkShape = (via: Via): LinkShape => {
    switch (via.kind) {
        case 'arc':
            return {
                dashed: false,
                head: via.direction === 'out' ? 'box' : 'centre',
            };
        case 'statVars':
            return { dashed: true, heads: via.centre === null ? 'box' : 'outward' };
        case 'valueList':
            return { dashed: true, heads: 'inward' };
    }
};

/** In reading order: `start` is top or left, `end` is bottom or right. */
export type End = 'start' | 'end';

/**
 * The head on each half of a join, in reading order, or null for none. `boxFirst` says that the box
 * sits above the join or left of it.
 */
export const headsOf = (shape: LinkShape, boxFirst: boolean): readonly [End | null, End | null] => {
    const atBox: readonly [End | null, End | null] = boxFirst ? ['start', null] : [null, 'end'];
    const atCentre: readonly [End | null, End | null] = boxFirst ? [null, 'end'] : ['start', null];
    if (!shape.dashed) return shape.head === 'box' ? atBox : atCentre;
    switch (shape.heads) {
        case 'outward':
            return ['start', 'end'];
        case 'inward':
            return ['end', 'start'];
        case 'box':
            return atBox;
    }
};

export const BOX_LIMIT = 8;

const SAME_KIND: Record<Kind, readonly Kind[]> = {
    class: ['class', 'valueList'],
    valueList: ['valueList'],
    property: ['property'],
    value: ['value'],
};

const ARC_WORDS: Readonly<Record<ArcProperty, string>> = {
    subClassOf: 'is a kind of',
    subPropertyOf: 'narrows',
    specializationOf: 'is a narrower value of',
    typeOf: 'is a member of',
    rangeIncludes: 'takes values from',
};

const ARC_OBJECTS: Readonly<Record<ArcProperty, (node: SchemaNode) => readonly string[]>> = {
    subClassOf: (node) => node.sub_class_of,
    subPropertyOf: (node) => node.sub_property_of,
    specializationOf: (node) => node.specialization_of,
    typeOf: (node) => node.types,
    rangeIncludes: (node) => node.range_includes,
};

const BROADER_ARCS: readonly ArcProperty[] = ['subClassOf', 'subPropertyOf', 'specializationOf'];

const ROLE_ARC: Readonly<Record<Role, StatVarProperty>> = {
    measured: 'measuredProperty',
    between: 'observationProperties',
    split: 'constraintProperties',
};

const hasRole = (pattern: SchemaPattern, role: Role, id: string): boolean => {
    switch (role) {
        case 'measured':
            return pattern.measured_property === id;
        case 'between':
            return pattern.observation_properties.includes(id);
        case 'split':
            return pattern.constraint_properties.includes(id);
    }
};

const arcVia = (
    model: Model,
    centre: string,
    ids: readonly string[],
    arcs: readonly ArcProperty[],
    direction: 'out' | 'in',
): Via => {
    const holds = (arc: ArcProperty, entry: string): boolean => {
        const [subject, object] = direction === 'out' ? [centre, entry] : [entry, centre];
        const node = model.node(subject);
        return node !== undefined && ARC_OBJECTS[arc](node).includes(object);
    };
    return Object.freeze({
        kind: 'arc',
        properties: Object.freeze(arcs.filter((arc) => ids.some((entry) => holds(arc, entry)))),
        direction,
    });
};

const andNarrower = (model: Model, classId: string): Set<string> => {
    const seen = new Set([classId]);
    for (const next of seen) {
        for (const child of model.narrower(next)) seen.add(child);
    }
    return seen;
};

const patternsCache = new WeakMap<Model, readonly SchemaPattern[]>();

const allPatterns = (model: Model): readonly SchemaPattern[] => {
    let patterns = patternsCache.get(model);
    if (patterns === undefined) {
        patterns = Object.freeze(model.datasets.flatMap((dataset) => dataset.patterns));
        patternsCache.set(model, patterns);
    }
    return patterns;
};

const patternsAbout = (model: Model, classId: string): readonly SchemaPattern[] => {
    const about = andNarrower(model, classId);
    return allPatterns(model).filter(
        (pattern) => pattern.population_type !== null && about.has(pattern.population_type),
    );
};

const classRoleVia = (
    classId: string,
    role: Role,
    ids: readonly string[],
    about: readonly SchemaPattern[],
): Via => {
    const direct = new Set<string>();
    let statVars = 0;
    let kinds = false;
    for (const pattern of about) {
        const used = ids.filter((entry) => hasRole(pattern, role, entry));
        if (used.length === 0) continue;
        statVars += pattern.stat_var_count;
        if (pattern.population_type === classId) for (const entry of used) direct.add(entry);
        else kinds = true;
    }
    return Object.freeze({
        kind: 'statVars',
        centre: Object.freeze(['populationType'] as const),
        entries: Object.freeze([ROLE_ARC[role]]),
        statVars,
        kinds,
        kindsOnly: ids.filter((entry) => !direct.has(entry)).length,
    });
};

/** For a property's "Used with" box, where StatVars about each entry use the property in some
 *  role. */
const usedWithVia = (model: Model, propertyId: string, ids: readonly string[]): Via => {
    const classes = new Set(ids);
    const roles = new Set<Role>();
    let statVars = 0;
    for (const pattern of allPatterns(model)) {
        if (pattern.population_type === null || !classes.has(pattern.population_type)) continue;
        const held = ROLES.filter((role) => hasRole(pattern, role, propertyId));
        if (held.length === 0) continue;
        statVars += pattern.stat_var_count;
        for (const role of held) roles.add(role);
    }
    return Object.freeze({
        kind: 'statVars',
        centre: Object.freeze(
            ROLES.filter((role) => roles.has(role)).map((role) => ROLE_ARC[role]),
        ),
        entries: Object.freeze(['populationType'] as const),
        statVars,
        kinds: false,
        kindsOnly: 0,
    });
};

const datasetVia = (
    view: DatasetView,
    ids: readonly string[],
    arc: 'populationType' | Role,
): Via => {
    const uses = (pattern: SchemaPattern): boolean =>
        arc === 'populationType'
            ? pattern.population_type !== null && ids.includes(pattern.population_type)
            : ids.some((entry) => hasRole(pattern, arc, entry));
    return Object.freeze({
        kind: 'statVars',
        centre: null,
        entries: Object.freeze([arc === 'populationType' ? arc : ROLE_ARC[arc]]),
        statVars: view.patterns
            .filter(uses)
            .reduce((sum, pattern) => sum + pattern.stat_var_count, 0),
        kinds: false,
        kindsOnly: 0,
    });
};

const EACH = 'each of these';

const tripleText = (centre: string, side: Side, via: Via, label: (id: string) => string) => {
    switch (via.kind) {
        case 'arc': {
            const [subject, object] = via.direction === 'out' ? [centre, EACH] : [EACH, centre];
            return `${subject} → ${via.properties.join(' or ')} → ${object}`;
        }
        case 'valueList':
            return `${EACH} → rangeIncludes → ${label(via.list)} ← typeOf ← ${centre}`;
        case 'statVars': {
            const statVars =
                via.centre === null
                    ? `${plural(via.statVars, 'StatVar')} of ${centre}`
                    : plural(via.statVars, 'StatVar');
            const entries = via.entries.join(' or ');
            const centreEnd =
                via.centre === null
                    ? null
                    : [via.centre.join(' or '), via.kinds ? `${centre} or a kind of it` : centre];
            if (side === 'left') {
                const tail = centreEnd === null ? '' : ` · ${centreEnd[0]} → ${centreEnd[1]}`;
                return `${EACH} ← ${entries} · ${statVars}${tail}`;
            }
            const head = centreEnd === null ? '' : `${centreEnd[1]} ← ${centreEnd[0]} · `;
            return `${head}${statVars} · ${entries} → ${EACH}`;
        }
    }
};

const sentenceText = (centre: string, via: Via, label: (id: string) => string): string => {
    switch (via.kind) {
        case 'arc': {
            const arcs = via.properties.join(' or ');
            return via.direction === 'out'
                ? `Graph link: ${centre} ${arcs} each entry.`
                : `Graph link: each entry ${arcs} ${centre}.`;
        }
        case 'valueList':
            return `Graph link: each entry rangeIncludes ${label(via.list)}, and ${centre} typeOf ${label(via.list)}.`;
        case 'statVars': {
            const statVars = plural(via.statVars, 'StatVar');
            const entries = via.entries.join(' or ');
            if (via.centre === null) {
                return `Graph link: ${statVars} of ${centre} have each entry as their ${entries}.`;
            }
            const arcs = via.centre.join(' or ');
            if (via.entries.includes('populationType')) {
                return `Graph link: ${statVars} have each entry as their ${entries} and ${centre} as their ${arcs}.`;
            }
            const about = via.kinds ? `${centre} or a kind of it` : centre;
            return `Graph link: ${statVars} have ${about} as their ${arcs} and each entry as their ${entries}.`;
        }
    }
};

type BoxSpec = {
    readonly key: string;
    readonly side: Side;
    readonly title: string;
    readonly ids: readonly string[];
    readonly via: Via;
    readonly phrase?: string;
    readonly more?: FocusBox['more'];
    readonly values?: FocusBox['values'];
};

const box = (centre: string, label: (id: string) => string, spec: BoxSpec): FocusBox => {
    const { via } = spec;
    const join =
        via.kind === 'arc'
            ? via.properties.map((arc) => ARC_WORDS[arc]).join(' or ')
            : (spec.phrase ?? '');
    const note =
        via.kind === 'statVars' && via.kindsOnly > 0
            ? `${count(via.kindsOnly)} of these only through StatVars about kinds of ${centre}.`
            : null;
    const sentence = sentenceText(centre, via, label);
    return Object.freeze({
        key: spec.key,
        side: spec.side,
        title: spec.title,
        join,
        via,
        triple: tripleText(centre, spec.side, via, label),
        note,
        sentence: note === null ? sentence : `${sentence} ${note}`,
        ids: Object.freeze([...spec.ids]),
        more: spec.more ?? 'panel',
        values: spec.values ?? null,
    });
};

const boxesCache = new WeakMap<Model, Map<string, readonly FocusBox[]>>();

export function nodeBoxes(model: Model, id: string): readonly FocusBox[] {
    let byId = boxesCache.get(model);
    if (byId === undefined) {
        byId = new Map();
        boxesCache.set(model, byId);
    }
    const cached = byId.get(id);
    if (cached !== undefined) return cached;
    const boxes = buildNodeBoxes(model, id);
    byId.set(id, boxes);
    return boxes;
}

function buildNodeBoxes(model: Model, id: string): readonly FocusBox[] {
    const kind = model.kind(id);
    if (kind === undefined) return [];

    const ofKind = (ids: readonly string[]): readonly string[] =>
        ids.filter((other) => {
            const otherKind = model.kind(other);
            return otherKind === undefined || SAME_KIND[kind].includes(otherKind);
        });
    const narrower = model.byUse(
        model.narrower(id).filter((other) => {
            const otherKind = model.kind(other);
            return otherKind !== undefined && SAME_KIND[kind].includes(otherKind);
        }),
    );
    const make = (spec: BoxSpec) => box(model.label(id), model.label, spec);
    const broaderBox = (title: string, ids: readonly string[]) =>
        make({
            key: 'up',
            side: 'up',
            title,
            ids,
            via: arcVia(model, id, ids, BROADER_ARCS, 'out'),
        });
    const narrowerBox = (title: string) =>
        make({
            key: 'down',
            side: 'down',
            title,
            ids: narrower,
            via: arcVia(model, id, narrower, BROADER_ARCS, 'in'),
        });
    const rangeBox = (key: string, title: string, ids: readonly string[]) =>
        make({
            key,
            side: 'left',
            title,
            ids,
            via: arcVia(model, id, ids, ['rangeIncludes'], 'in'),
        });

    const roleBoxes = (more: FocusBox['more']): FocusBox[] => {
        const { groups } = model.propertiesOf(id);
        const about = patternsAbout(model, id);
        const role = (group: Role, title: string, phrase: string) => {
            const ids = groups[group].map((entry) => entry.id);
            return make({
                key: group,
                side: 'right',
                title,
                ids,
                via: classRoleVia(id, group, ids, about),
                phrase,
                more,
            });
        };
        return [
            role('measured', 'What is measured', 'measured as'),
            role('between', 'Between whom', 'between'),
            role('split', 'Split by', 'split by'),
        ];
    };

    const boxes: FocusBox[] = [];
    switch (kind) {
        case 'class': {
            boxes.push(
                broaderBox('A kind of', model.byUse(ofKind(model.broader(id)))),
                rangeBox(
                    'left',
                    'It can be the value of',
                    model.byUse(model.propertiesWithRange(id)),
                ),
                ...roleBoxes('list'),
                narrowerBox('Kinds of it'),
            );
            break;
        }
        case 'property': {
            const usedWith = model.usedWith(id).map((use) => use.classId);
            const range = model.byUse(model.node(id)?.range_includes ?? []);
            boxes.push(
                broaderBox('Narrows', model.byUse(model.broader(id))),
                make({
                    key: 'left',
                    side: 'left',
                    title: 'Used with',
                    ids: usedWith,
                    via: usedWithVia(model, id, usedWith),
                    phrase: 'has',
                }),
                make({
                    key: 'right',
                    side: 'right',
                    title: 'Takes its value from',
                    ids: range,
                    via: arcVia(model, id, range, ['rangeIncludes'], 'out'),
                }),
                narrowerBox('Narrowed by'),
            );
            break;
        }
        case 'valueList':
            boxes.push(
                broaderBox('Part of', model.byUse(ofKind(model.broader(id)))),
                rangeBox('left', 'Set with', model.byUse(model.propertiesWithRange(id))),
                narrowerBox('Narrower lists'),
            );
            break;
        case 'value': {
            const list = model.valueListOf(id);
            const lists = list === undefined ? [] : [list];
            boxes.push(
                make({
                    key: 'list',
                    side: 'up',
                    title: 'Value list',
                    ids: lists,
                    via: arcVia(model, id, lists, ['typeOf'], 'out'),
                }),
                broaderBox('Broader value', model.byUse(ofKind(model.broader(id)))),
            );
            if (list !== undefined) {
                boxes.push(
                    make({
                        key: 'left',
                        side: 'left',
                        title: 'Set with',
                        ids: model.byUse(model.propertiesWithRange(list)),
                        via: { kind: 'valueList', list },
                        phrase: 'takes this value',
                    }),
                );
            }
            if (model.isPopulationType(id)) boxes.push(...roleBoxes('panel'));
            boxes.push(narrowerBox('Narrower values'));
            break;
        }
    }
    return Object.freeze(boxes.filter((entry) => entry.ids.length > 0));
}
/**
 * How many properties a class declares that no dataset's pattern about it uses. 0 for any other id.
 */
export function definedNotUsed(model: Model, id: string): number {
    return model.kind(id) === 'class' ? model.propertiesOf(id).groups.unused.length : 0;
}

/**
 * A value list's panel lists its members' use instead. A StatVar is used only when another StatVar
 * names it, as a denominator names `Count_Person`.
 */
export function listsUsers(model: Model, id: string): boolean {
    if (model.kind(id) === 'valueList') return false;
    const statVar = model.node(id)?.types.includes('StatisticalVariable') ?? false;
    return !statVar || model.usage(id).total > 0;
}

export function datasetBoxes(view: DatasetView): readonly FocusBox[] {
    const values = new Map<string, ValuesUsed>();
    for (const split of view.splits) {
        if (split.values !== null) values.set(split.property, split.values);
    }
    const splits = view.splits.map((split) => split.property);
    const make = (spec: BoxSpec) => box(view.label, (id) => id, spec);
    const used = (
        key: string,
        side: Side,
        title: string,
        phrase: string,
        ids: readonly string[],
        arc: 'populationType' | Role,
    ) => make({ key, side, title, ids, phrase, via: datasetVia(view, ids, arc) });
    const boxes = [
        used('about', 'left', 'What it is about', 'about', view.populationTypes, 'populationType'),
        used('measured', 'right', 'What it measures', 'measures', view.measured, 'measured'),
        used('between', 'right', 'Between whom', 'between', view.between, 'between'),
        make({
            key: 'split',
            side: 'right',
            title: 'Split by',
            ids: splits,
            phrase: 'split by',
            via: datasetVia(view, splits, 'split'),
            values,
        }),
    ];
    return Object.freeze(boxes.filter((entry) => entry.ids.length > 0));
}

/**
 * A property's declared domain when it differs from the classes the picture shows it used with.
 * Null when they match or the property declares none.
 */
export function declaredDomain(model: Model, id: string): readonly string[] | null {
    const domain = model.node(id)?.domain_includes ?? [];
    if (domain.length === 0) return null;
    const used = new Set(model.usedWith(id).map((use) => use.classId));
    const same = domain.length === used.size && domain.every((classId) => used.has(classId));
    return same ? null : domain;
}

export type OpenEntryValue =
    | { readonly kind: 'node'; readonly id: string; readonly name: string }
    | { readonly kind: 'text'; readonly text: string };

export type OpenEntry = {
    readonly property: string;
    readonly label: string;
    readonly values: readonly OpenEntryValue[];
};

/**
 * A dcid value the model has is a `node`, named by its full label where two values of the line
 * share a plain name. Anything else is `text`.
 */
export function openEntries(model: Model, id: string): readonly OpenEntry[] {
    const node = model.node(id);
    if (!node) return [];
    return Object.entries(node.other_properties).map(([property, values]) => {
        const held = new Set(
            values.flatMap((value) =>
                'ref' in value && (model.node(value.ref) || model.dataset(value.ref))
                    ? [value.ref]
                    : [],
            ),
        );
        const sharing = new Map<string, number>();
        for (const ref of held) {
            const name = plainName(model, ref);
            sharing.set(name, (sharing.get(name) ?? 0) + 1);
        }
        const nameOf = (ref: string): string => {
            const name = plainName(model, ref);
            return (sharing.get(name) ?? 0) > 1 ? model.label(ref) : name;
        };
        return {
            property,
            label: model.label(property),
            values: values.map((value): OpenEntryValue => {
                if ('value' in value) return { kind: 'text', text: value.value };
                return held.has(value.ref)
                    ? { kind: 'node', id: value.ref, name: nameOf(value.ref) }
                    : { kind: 'text', text: value.ref };
            }),
        };
    });
}

export type Centre = { readonly kind: 'node' | 'dataset'; readonly id: string };

export type CentreSub =
    | { readonly kind: 'statVars'; readonly count: number }
    | { readonly kind: 'codes'; readonly codes: readonly string[] }
    | { readonly kind: 'dcid'; readonly id: string };

export type CentreHeading = {
    readonly kind: string;
    readonly name: string;
    readonly sub: CentreSub | null;
    readonly declaredBy: string | null;
};

/** A value is read by its types, so a UN series reads as its series class. */
export const termKindWords = (model: Model, term: UsageTerm | undefined): string => {
    if (term === undefined) return 'Not in the DFO model';
    if (term.types.includes('Class')) return KIND_WORDS.class;
    if (term.types.includes('Property')) return KIND_WORDS.property;
    return kindWords(model, 'value', term.types);
};

/**
 * A term the model has no node for has its kind followed by where its origin sits, such as
 * "Property in the UN System Data Commons", so two terms with one label read apart. Null for a
 * dataset the model lacks.
 */
export function centreHeading(
    model: Model,
    centre: Centre,
    sources: TermSources = { usage: {}, terms: [] },
): CentreHeading | null {
    if (centre.kind === 'dataset') {
        const view = model.datasetView(centre.id);
        if (!view) return null;
        return {
            kind: KIND_WORDS.dataset,
            name: view.label,
            sub: { kind: 'statVars', count: view.statVarCount },
            declaredBy: null,
        };
    }
    const declaredBy = termOrigin(model, sources, centre.id);
    const kind = model.kind(centre.id);
    if (kind !== undefined) {
        const node = model.node(centre.id);
        const codes = node?.classification_code ?? [];
        return {
            kind: kindWords(model, kind, node?.types ?? []),
            name: model.label(centre.id),
            sub: codes.length > 0 ? { kind: 'codes', codes } : null,
            declaredBy,
        };
    }
    const term = model.term(centre.id);
    const row = term === undefined ? outsideTerm(sources.terms, centre.id) : undefined;
    const words = row === undefined ? termKindWords(model, term) : KIND_WORDS[kindOfTerm(row)];
    const known = term !== undefined || row !== undefined;
    return {
        kind: known && declaredBy !== null ? `${words} ${declarerPlace(declaredBy)}` : words,
        name: row?.label ?? model.label(centre.id),
        sub: { kind: 'dcid', id: centre.id },
        declaredBy,
    };
}

/**
 * The dataset whose use the picture marks: the filtered dataset, except on its own view, where
 * every entry would have the same mark.
 */
export const pictureLens = (centre: Centre, show: DatasetFilter): string | null => {
    if (show.kind !== 'dataset') return null;
    return centre.kind === 'dataset' && centre.id === show.id ? null : show.id;
};

/** At least 1 for any share, so a small one does not round down to none. */
export const sharePercent = (part: number, whole: number): number =>
    part <= 0 || whole <= 0 ? 0 : Math.max(1, Math.round((100 * part) / whole));

/**
 * "under 1%" below half a percent, where sharePercent's floor of 1 would make a long tail of rows
 * each read "1%".
 */
export const shareWords = (part: number, whole: number): string =>
    part > 0 && whole > 0 && (100 * part) / whole < 0.5
        ? 'under 1%'
        : `${sharePercent(part, whole)}%`;

const PERIOD_WORDS: Readonly<Record<string, string>> = {
    P1Y: 'Yearly',
    P3M: 'Quarterly',
    P1M: 'Monthly',
    P1D: 'Daily',
};

export const periodText = (code: string): string => {
    const words = PERIOD_WORDS[code];
    return words === undefined ? code : `${words} (${code})`;
};
