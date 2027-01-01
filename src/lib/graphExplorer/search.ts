/** Search over the model. With the outside terms lists it also reaches terms the model lacks. */
import { kindOfTerm, openNames, type Kind, type Model } from './model.ts';
import type { SchemaTerm } from './wire.ts';

export type MatchRank = 'exact' | 'word' | 'prefix' | 'substring';

export type SearchHit = {
    readonly id: string;
    readonly kind: Kind | 'dataset';
    readonly label: string;
    readonly match: MatchRank;
    /** An origin as a node's `declared_by`. Null for a dataset, or when the graph names none. */
    readonly declaredBy: string | null;
    /** False for a term found only in the terms list. */
    readonly inModel: boolean;
};

export type SearchResult = {
    readonly hits: readonly SearchHit[];
    readonly total: number;
};

export type SearchOptions = {
    readonly outside?: readonly SchemaTerm[];
    readonly limit?: number;
};

const RANKS: readonly MatchRank[] = ['exact', 'word', 'prefix', 'substring'];

/** `ONEClimateFinance` reads as one, climate, finance. */
const words = (text: string): string[] =>
    text
        .replace(/([\p{Ll}\p{Nd}])(\p{Lu})/gu, '$1 $2')
        .replace(/(\p{Lu})(\p{Lu}\p{Ll})/gu, '$1 $2')
        .toLowerCase()
        .split(/[^\p{L}\p{Nd}]+/u)
        .filter((word) => word !== '');

const holdsWords = (field: readonly string[], query: readonly string[]): boolean => {
    if (query.length === 0 || query.length > field.length) return false;
    for (let start = 0; start + query.length <= field.length; start++) {
        if (query.every((word, offset) => field[start + offset] === word)) return true;
    }
    return false;
};

/** An index into RANKS. Whole words match across punctuation and case. */
const rankOf = (
    field: string,
    query: string,
    queryWords: readonly string[],
): number | undefined => {
    const text = field.toLowerCase();
    if (text === query) return 0;
    const first = queryWords[0];
    if (first !== undefined && text.includes(first) && holdsWords(words(field), queryWords))
        return 1;
    if (text.startsWith(query)) return 2;
    return text.includes(query) ? 3 : undefined;
};

const bestMatch = (
    query: string,
    queryWords: readonly string[],
    fields: readonly (string | null)[],
): MatchRank | undefined => {
    let best: number | undefined;
    for (const field of fields) {
        if (field === null) continue;
        const rank = rankOf(field, query, queryWords);
        if (rank !== undefined && (best === undefined || rank < best)) best = rank;
    }
    return best === undefined ? undefined : RANKS[best];
};

const tier = (hit: SearchHit): number => {
    if (!hit.inModel) return 2;
    return hit.declaredBy === 'base' || hit.declaredBy === 'un_system' ? 1 : 0;
};

/**
 * Ranked by match first, then DFO terms and datasets, then the model's base and UN System terms,
 * then terms outside the model, then the shorter label. An exact base hit therefore lists above a
 * DFO prefix hit.
 */
export function search(model: Model, query: string, options: SearchOptions = {}): SearchResult {
    const { outside = [], limit = 12 } = options;
    const needle = query.trim().toLowerCase();
    if (needle === '') return { hits: [], total: 0 };
    const needleWords = words(needle);

    const hits: SearchHit[] = [];
    for (const node of model.nodes) {
        const match = bestMatch(needle, needleWords, [
            node.label,
            node.ref,
            ...node.alternate_name,
            ...node.classification_code,
            ...openNames(node),
        ]);
        if (match === undefined) continue;
        hits.push({
            id: node.ref,
            kind: model.kind(node.ref) ?? 'value',
            label: model.label(node.ref),
            match,
            declaredBy: node.declared_by,
            inModel: true,
        });
    }
    for (const dataset of model.datasets) {
        const match = bestMatch(needle, needleWords, [dataset.label, dataset.ref]);
        if (match === undefined) continue;
        hits.push({
            id: dataset.ref,
            kind: 'dataset',
            label: model.label(dataset.ref),
            match,
            declaredBy: null,
            inModel: true,
        });
    }
    for (const term of outside) {
        if (term.declared_by === 'dfo' || model.node(term.ref)) continue;
        const match = bestMatch(needle, needleWords, [term.label, term.ref]);
        if (match === undefined) continue;
        hits.push({
            id: term.ref,
            kind: kindOfTerm(term),
            label: term.label ?? term.ref,
            match,
            declaredBy: term.declared_by,
            inModel: false,
        });
    }

    hits.sort(
        (a, b) =>
            RANKS.indexOf(a.match) - RANKS.indexOf(b.match) ||
            tier(a) - tier(b) ||
            a.label.length - b.label.length ||
            a.label.localeCompare(b.label, 'en') ||
            (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
    );
    return { hits: hits.slice(0, limit), total: hits.length };
}

/** Wraps at both ends. `current` is -1 when none is active. */
export const stepActive = (current: number, step: 1 | -1, count: number): number => {
    if (count === 0) return -1;
    if (current < 0) return step === 1 ? 0 : count - 1;
    return (current + step + count) % count;
};

/** The active hit, else the first. Null while the list is hidden or empty. */
export const enterChoice = (active: number, count: number, shown: boolean): number | null => {
    if (!shown || count === 0) return null;
    return active >= 0 && active < count ? active : 0;
};

export const escapeAction = (shown: boolean): 'close' | 'clear' => (shown ? 'close' : 'clear');

export const searchPlaceholder = (model: 'loading' | 'ready' | 'failed'): string =>
    model === 'ready'
        ? 'Search names, codes and dcids'
        : model === 'loading'
          ? 'Loading the model'
          : 'Search is off until the model loads';
