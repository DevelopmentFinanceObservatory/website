/**
 * The vocabularies of the search usage events (docs/analytics.md), and the `/data` URLs that pass a
 * search's source on.
 */

/**
 * Where a search's text came from. `route_back` is Studio's way back after a routed move,
 * `move_back` is Back to the entry an automatic move leaves, `route_stay` is the reader staying on
 * the data search of a question the router sent to Studio, and `routing_off` is any other
 * `routing=off` URL, such as a reload or a copied link.
 */
export type SearchSource =
    | 'typed'
    | 'example'
    | 'catalogue'
    | 'refine'
    | 'retry'
    | 'permalink'
    | 'share'
    | 'version_link'
    | 'route_back'
    | 'move_back'
    | 'route_stay'
    | 'routing_off';

/**
 * Passes a search's source from another page or history entry. `/data` reads it once and strips it
 * from the URL before the search settles, so a copied link has `?q=` alone and records `permalink`,
 * or `routing_off` with `routing=off`.
 */
export const HANDOFF_SOURCE_PARAM = 'via';

export const handoffHref = (query: string, via: 'typed' | 'example'): string =>
    `/data?q=${encodeURIComponent(query)}&${HANDOFF_SOURCE_PARAM}=${via}`;

/** `permalink` for anything but `typed` or `example`, a missing param included. */
export const handoffSource = (via: string | null): SearchSource =>
    via === 'typed' || via === 'example' ? via : 'permalink';

/**
 * Keeps the search API's Studio router off (`routing=off`) for the question in `q`. The URL keeps
 * it while the page shows that question, so a reload, Back and Forward, and a copied link all
 * search it as data too.
 */
const HANDOFF_ROUTING_PARAM = 'routing';

export const routingOffFor = (params: URLSearchParams, query: string): boolean =>
    params.get(HANDOFF_ROUTING_PARAM) === 'off' && params.get('q') === query;

export const dataSearchHref = ({
    query,
    state,
    routingOff,
}: {
    query: string;
    state?: string;
    routingOff: boolean;
}): string =>
    `/data?q=${encodeURIComponent(query)}${state ? `&s=${state}` : ''}${
        routingOff ? `&${HANDOFF_ROUTING_PARAM}=off` : ''
    }`;

/** Searches `query` as data, and has `via=route_back` so the search records it. */
export const routeBackHref = (query: string): string =>
    `${dataSearchHref({ query, routingOff: true })}&${HANDOFF_SOURCE_PARAM}=route_back`;

export const moveBackHref = (query: string): string =>
    `${dataSearchHref({ query, routingOff: true })}&${HANDOFF_SOURCE_PARAM}=move_back`;

const routingOffSource = (via: string | null): SearchSource =>
    via === 'route_back' || via === 'move_back' ? via : 'routing_off';

/** The URL is null when there was no `via` to strip. `routing=off` stays in it. */
export const handoffArrival = (
    params: URLSearchParams,
): { source: SearchSource; href: string | null } => {
    const rest = new URLSearchParams(params);

    rest.delete(HANDOFF_SOURCE_PARAM);

    return {
        source:
            params.get(HANDOFF_ROUTING_PARAM) !== 'off'
                ? handoffSource(params.get(HANDOFF_SOURCE_PARAM))
                : routingOffSource(params.get(HANDOFF_SOURCE_PARAM)),
        href: rest.toString() === params.toString() ? null : `/data?${rest}`,
    };
};

/** `replay` is a permalink's stored edits, posted once after its base run lands. */
export type EditKind =
    | 'slot'
    | 'entity'
    | 'window'
    | 'facet'
    | 'pick'
    | 'measure'
    | 'dataset'
    | 'parsed'
    | 'shared'
    | 'replay';

export type SearchOutcome =
    'definite' | 'candidates' | 'no_data' | 'unsupported' | 'mixed' | 'catalogue' | 'declined';

export type AnswerKind = 'resolution' | 'catalogue' | 'declined';

/** `superseded`: a newer post or the starting point replaced it. `left`: the search unmounted. */
export type AbandonReason = 'hidden' | 'superseded' | 'reset' | 'left';
