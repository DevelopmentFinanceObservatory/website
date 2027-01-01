import type { OriginSwitch } from './explore.ts';
import { SCHEMA_URL } from './load.ts';
import { declarerPlace, kindWords, type Model } from './model.ts';
import type { SearchHit } from './search.ts';
import type { GraphSearchHit, GraphSearchSource } from './wire.ts';

export const GRAPH_SEARCH_MIN_LENGTH = 3;

export const GRAPH_SEARCH_PAUSE_MS = 350;

/** Above the 8 s the route gives its reads. */
export const GRAPH_SEARCH_TIMEOUT_MS = 12_000;

/** The route caps a query at 256 characters. */
const GRAPH_SEARCH_MAX_LENGTH = 256;

/** Null when the query is too short or too long to send. */
export const graphSearchUrl = (
    query: string,
    switches: Readonly<Record<OriginSwitch, boolean>>,
): string | null => {
    const text = query.trim();
    if (text.length < GRAPH_SEARCH_MIN_LENGTH || text.length > GRAPH_SEARCH_MAX_LENGTH) return null;
    const params = new URLSearchParams({
        q: text,
        base: switches.base ? '1' : '0',
        un: switches.un ? '1' : '0',
    });
    return `${SCHEMA_URL}/search?${params.toString()}`;
};

/** The graph's hits the model's own results do not already list, in the graph's order. */
export const newGraphHits = (
    graph: readonly GraphSearchHit[],
    local: readonly Pick<SearchHit, 'id'>[],
): readonly GraphSearchHit[] => {
    const listed = new Set(local.map((hit) => hit.id));
    return graph.filter((hit) => !listed.has(hit.ref));
};

export const describeGraphHit = (model: Model, hit: GraphSearchHit): string => {
    const kind = hit.types.includes('Class')
        ? kindWords(model, 'class', [])
        : hit.types.includes('Property')
          ? kindWords(model, 'property', [])
          : hit.types.includes('StatisticalVariable')
            ? 'StatVar'
            : hit.types.length === 0
              ? 'Node'
              : kindWords(model, 'value', hit.types);
    return `${kind} ${declarerPlace(hit.declared_by)}`;
};

const SOURCE_WORDS: Readonly<Record<GraphSearchSource, string>> = {
    dcid: 'the dcid check',
    names: 'the name search',
    dfo: 'DFO StatVars',
    base: 'base Data Commons StatVars',
    un_system: 'UN System StatVars',
    labels: 'the read of names and types',
};

export const unavailableLine = (sources: readonly GraphSearchSource[]): string | null => {
    if (sources.length === 0) return null;
    const words = sources.map((source) => SOURCE_WORDS[source]);
    const named =
        words.length === 1
            ? words[0]
            : `${words.slice(0, -1).join(', ')}${words.length > 2 ? ',' : ''} and ${words.at(-1)}`;
    return `No answer from ${named}.`;
};
