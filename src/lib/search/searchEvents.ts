/**
 * The vocabularies of the search usage events (docs/analytics.md), which
 * v2/events.ts builds and db/event-export.ts exports, and the `/data` URLs
 * that carry a search's source from one page or history entry to another.
 */

/** Where a search's text came from: the prompt, an example sentence, the
 *  starting point's catalogue, a refine of the heading, a retry, a `?q=`
 *  permalink, a share link, a dataset version link (`?spec=`), Studio's way
 *  back after a routed move (`route_back`), Back to the entry an automatic
 *  move leaves (`move_back`), the reader staying on the data search of a
 *  question the router sent to Studio (`route_stay`), or any other
 *  `routing=off` URL (`routing_off`: a reload, a copied link). */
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

/** The `/data` query param that carries a search's source from another
 *  page or history entry: a prompt's `typed` or `example`, Studio's way
 *  back (`route_back`), or the entry an automatic move leaves
 *  (`move_back`). `/data` reads it once and strips it from the URL before
 *  the search settles, so a copied link holds `?q=` alone and records
 *  `permalink`, or `routing_off` with `routing=off`. */
export const HANDOFF_SOURCE_PARAM = 'via';

/** The `/data` URL a prompt on another page sends its query to. */
export const handoffHref = (query: string, via: 'typed' | 'example'): string =>
    `/data?q=${encodeURIComponent(query)}&${HANDOFF_SOURCE_PARAM}=${via}`;

/** The source of a `?q=` arrival: the handoff's own `typed` or `example`,
 *  and `permalink` for anything else, a missing param included. */
export const handoffSource = (via: string | null): SearchSource =>
    via === 'typed' || via === 'example' ? via : 'permalink';

/** The `/data` query param that keeps the search API's Studio router off
 *  (`routing=off`) for the question in `q`. Studio's way back sets it, and
 *  so does an automatic move on the history entry it leaves, so the
 *  question is searched as data. The URL keeps it while the page shows
 *  that question, so a reload, Back and Forward, and a copied link all
 *  search it as data too. */
export const HANDOFF_ROUTING_PARAM = 'routing';

/** Whether a search of `query` stays out of the Studio router: the URL
 *  holds `routing=off` for that same question. A new question drops it. */
export const routingOffFor = (params: URLSearchParams, query: string): boolean =>
    params.get(HANDOFF_ROUTING_PARAM) === 'off' && params.get('q') === query;

/** The `/data` URL of the view on screen: the question, its edits' encoded
 *  permalink state when it has any, and `routing=off` while the router
 *  stays off for it (routingOffFor). */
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

/** The `/data` URL of Studio's way back. It searches `query` as data, with
 *  no Studio router, and carries `via=route_back` so the search records
 *  it. */
export const routeBackHref = (query: string): string =>
    `${dataSearchHref({ query, routingOff: true })}&${HANDOFF_SOURCE_PARAM}=route_back`;

/** The `/data` URL an automatic move writes into the history entry it
 *  leaves. It searches `query` as data, with no Studio router, and carries
 *  `via=move_back` so Back to it records that source. */
export const moveBackHref = (query: string): string =>
    `${dataSearchHref({ query, routingOff: true })}&${HANDOFF_SOURCE_PARAM}=move_back`;

const routingOffSource = (via: string | null): SearchSource =>
    via === 'route_back' || via === 'move_back' ? via : 'routing_off';

/** What a `/data` arrival's handoff params ask for: the search's source,
 *  and the URL with `via` stripped (null when the URL holds none).
 *  `routing=off` stays in the URL. With it the source is `route_back` for
 *  Studio's way back (routeBackHref), `move_back` for Back to the entry an
 *  automatic move leaves (moveBackHref), and `routing_off` for any other
 *  arrival. */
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

/** The control that posted an edit. `replay` is a permalink's
 *  stored edits, posted once after its base run lands. */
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

/** The verdict on an answer that `search.query`, `search.empty` and
 *  `search.edit` record as `outcome`. Stored events hold every one. */
export type SearchOutcome =
    'definite' | 'candidates' | 'no_data' | 'unsupported' | 'mixed' | 'catalogue' | 'declined';

/** What an answer was: its `kind` in the search events. */
export type AnswerKind = 'resolution' | 'catalogue' | 'declined';

/** Why a post ended in flight: the page was hidden, a newer post or the
 *  starting point replaced it, the reader reset the page, or the reader
 *  navigated away and the search unmounted. */
export type AbandonReason = 'hidden' | 'superseded' | 'reset' | 'left';
