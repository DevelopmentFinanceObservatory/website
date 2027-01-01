import type { OriginSwitch } from './explore.ts';
import type { Servable } from './load.ts';
import type { Model } from './model.ts';
import type { ProvenanceUsage, SchemaTerm, SchemaUsage } from './wire.ts';

export const LIST_HEAD = 8;

export type ListHead<TItem> = {
    readonly shown: readonly TItem[];
    readonly total: number;
    readonly long: boolean;
};

/** An entry `keep` names past the head joins the end, so a chosen dataset's pill stays on show. */
export function listHead<TItem>(
    items: readonly TItem[],
    {
        open,
        keep,
        head = LIST_HEAD,
    }: { open: boolean; keep?: (item: TItem) => boolean; head?: number },
): ListHead<TItem> {
    const long = items.length > head;
    if (open || !long) return { shown: items, total: items.length, long };
    const rest = keep === undefined ? [] : items.slice(head).filter(keep);
    return { shown: [...items.slice(0, head), ...rest], total: items.length, long };
}

export const LIST_CEILING = 60;

export type Matches<TItem> = { readonly hits: readonly TItem[]; readonly total: number };

/** The first `limit` entries that `matches` keeps, and how many it keeps in all. */
export function firstMatches<TItem>(
    items: readonly TItem[],
    matches: ((item: TItem) => boolean) | null = null,
    limit = LIST_CEILING,
): Matches<TItem> {
    if (matches === null) return { hits: items.slice(0, limit), total: items.length };
    const hits: TItem[] = [];
    let total = 0;
    for (const item of items) {
        if (!matches(item)) continue;
        total += 1;
        if (hits.length < limit) hits.push(item);
    }
    return { hits, total };
}

/** Ignores case and surrounding space. Null for blank text, which keeps every entry. */
export const textFilter = <TItem>(
    text: string,
    texts: (item: TItem) => readonly string[],
): ((item: TItem) => boolean) | null => {
    const needle = text.trim().toLowerCase();
    if (needle === '') return null;
    return (item) => texts(item).some((each) => each.toLowerCase().includes(needle));
};

export const termFilter = (
    model: Pick<Model, 'label'>,
    text: string,
): ((id: string) => boolean) | null => textFilter(text, (id: string) => [id, model.label(id)]);

/** Closed, the head is on show. Open, the whole list up to the ceiling. */
export const listOnShow = <TItem>(
    items: readonly TItem[],
    {
        open,
        matches = null,
        limit = LIST_CEILING,
    }: { open: boolean; matches?: ((item: TItem) => boolean) | null; limit?: number },
): { readonly head: ListHead<TItem>; readonly shown: Matches<TItem> } => {
    const head = listHead(items, { open });
    return { head, shown: firstMatches(head.shown, matches, limit) };
};

export type FilterNote =
    | { readonly kind: 'noMatch'; readonly text: string }
    | { readonly kind: 'ceiling'; readonly then: string };

/** Null when every match is on show, and for a blank filter over an empty list. */
export const filterNote = (text: string, matches: Matches<unknown>): FilterNote | null => {
    const blank = text.trim() === '';
    if (matches.total === 0) return blank ? null : { kind: 'noMatch', text: text.trim() };
    if (matches.total <= matches.hits.length) return null;
    return { kind: 'ceiling', then: blank ? 'Filter to find the rest.' : 'Type more to narrow.' };
};

/** Keeps the filtered dataset's entry past the head, so the bars show the reader's choice. */
export const datasetHead = <TItem extends { readonly dataset: string }>(
    items: readonly TItem[],
    { open, dataset }: { open: boolean; dataset: string | null },
): ListHead<TItem> =>
    listHead(items, {
        open,
        keep: dataset === null ? undefined : (item) => item.dataset === dataset,
    });

const byUseCache = new WeakMap<Model, readonly ProvenanceUsage[]>();

/** Most StatVars first, then by label. Computed once per model. */
export function datasetsByUse(model: Model): readonly ProvenanceUsage[] {
    const held = byUseCache.get(model);
    if (held !== undefined) return held;
    const sorted = Object.freeze(
        [...model.datasets].sort(
            (a, b) =>
                b.stat_var_count - a.stat_var_count ||
                model.label(a.ref).localeCompare(model.label(b.ref), 'en') ||
                (a.ref < b.ref ? -1 : 1),
        ),
    );
    byUseCache.set(model, sorted);
    return sorted;
}

export type ListColumn = { readonly dataset: ProvenanceUsage; readonly index: number };

export const columnsByUse = (model: Model, columns: readonly string[]): readonly ListColumn[] => {
    const columnAt = new Map(columns.map((dataset, index) => [dataset, index]));
    return datasetsByUse(model).flatMap((dataset) => {
        const index = columnAt.get(dataset.ref);
        return index === undefined ? [] : [{ dataset, index }];
    });
};

/** The DFO's datasets first, so outside ones never push them past the head. */
export const datasetsDfoFirst = (
    model: Model,
    outside: OutsideUsage,
): readonly ProvenanceUsage[] => {
    const byUse = datasetsByUse(model);
    const dfo = byUse.filter((dataset) => datasetOrigin(dataset, outside) === null);
    return dfo.length === byUse.length
        ? byUse
        : [...dfo, ...byUse.filter((dataset) => datasetOrigin(dataset, outside) !== null)];
};

const isOutsideOrigin = (origin: string | null): boolean =>
    origin === 'base' || origin === 'un_system';

/** Kinds with no outside origin first, each group in the order given. */
export const kindsDfoFirst = <TKind extends { readonly classId: string }>(
    kinds: readonly TKind[],
    origin: (id: string) => string | null,
): readonly TKind[] => {
    const outside = kinds.filter((kind) => isOutsideOrigin(origin(kind.classId)));
    if (outside.length === 0) return kinds;
    return [...kinds.filter((kind) => !outside.includes(kind)), ...outside];
};

export type OutsideUsage = { readonly base?: SchemaUsage; readonly un?: SchemaUsage };

export const landedUsage = (
    states: Readonly<Record<OriginSwitch, Servable<SchemaUsage> | null>>,
): OutsideUsage => {
    const landed = (state: Servable<SchemaUsage> | null) =>
        state?.status === 'ready' ? state.value : undefined;
    return { base: landed(states.base), un: landed(states.un) };
};

const provenanceSets = new WeakMap<SchemaUsage, ReadonlySet<ProvenanceUsage>>();

const provenancesOf = (document: SchemaUsage): ReadonlySet<ProvenanceUsage> => {
    const held = provenanceSets.get(document);
    if (held !== undefined) return held;
    const set = new Set(document.provenances);
    provenanceSets.set(document, set);
    return set;
};

/** Null for a DFO dataset, and for a ref that the DFO document also lists. */
export const datasetOrigin = (
    dataset: ProvenanceUsage,
    outside: OutsideUsage,
): 'base' | 'un_system' | null => {
    if (outside.base !== undefined && provenancesOf(outside.base).has(dataset)) return 'base';
    if (outside.un !== undefined && provenancesOf(outside.un).has(dataset)) return 'un_system';
    return null;
};

const termRefs = new WeakMap<SchemaUsage, ReadonlySet<string>>();

const usageTermRefs = (document: SchemaUsage): ReadonlySet<string> => {
    let refs = termRefs.get(document);
    if (refs === undefined) {
        refs = new Set((document.terms ?? []).map((term) => term.ref));
        termRefs.set(document, refs);
    }
    return refs;
};

const termIndexes = new WeakMap<readonly SchemaTerm[], ReadonlyMap<string, SchemaTerm>>();

const termIndex = (outside: readonly SchemaTerm[]): ReadonlyMap<string, SchemaTerm> => {
    const held = termIndexes.get(outside);
    if (held !== undefined) return held;
    const index = new Map(outside.map((term) => [term.ref, term]));
    termIndexes.set(outside, index);
    return index;
};

export const outsideTerm = (outside: readonly SchemaTerm[], id: string): SchemaTerm | undefined =>
    termIndex(outside).get(id);

export type TermSources = {
    readonly usage: OutsideUsage;
    readonly terms: readonly SchemaTerm[];
};

/**
 * The origin declaring a term: the schema node's, else the terms lists' row's, else that of the
 * outside usage document whose `terms` name it, base before UN. A terms list's row outranks a usage
 * document because a UN dataset may use a base property. The usage documents load on every visit
 * and name UN series that no terms list has, so a series has its tag whatever the switches say.
 */
export const termOrigin = (
    model: Pick<Model, 'node'>,
    { usage, terms }: TermSources,
    id: string,
): string | null => {
    const declared = model.node(id)?.declared_by;
    if (declared !== undefined && declared !== null) return declared;
    const row = outsideTerm(terms, id);
    if (row !== undefined) return row.declared_by;
    if (usage.base !== undefined && usageTermRefs(usage.base).has(id)) return 'base';
    if (usage.un !== undefined && usageTermRefs(usage.un).has(id)) return 'un_system';
    return null;
};
