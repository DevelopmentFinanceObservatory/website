/**
 * The props of the search usage events (docs/analytics.md): `search.query`,
 * `search.empty`, `search.edit` and `search.studio_handoff` all describe one
 * answer the same way. They give what the answer was (`kind`, and a declined
 * answer's `reason`), the operations the question asked for, what resolved
 * (each part's definition and counts) and what did not (each refused part's
 * reason).
 *
 * POST /api/events stores at most MAX_PROPS_BYTES of props, and one answer
 * can serve hundreds of StatVars and places, so a part's props grow with the
 * question alone and the free text is clipped. A role's places
 * are its named group, a sample of members and the count, and a slot's refs
 * are a sample and the count. The event then steps down a ladder until it
 * fits. The rungs are every source id, three source ids per part, a minimal
 * form per part, and last a floor of fixed size. The last two are marked
 * `truncated`.
 * The ladder runs on the complete props, `seeds` and a settled post's run
 * fields included, and every rung is measured as the route measures it
 * (`fitsProps`). The run fields stay on every rung, and the floor drops only
 * their `byStep`. The flat `specIds` and `measures` lists stay on every rung
 * too, and name each `resolved` entry by position, so no entry repeats its
 * spec id. The API takes at most six parts per question (`_PARSED_MAX_PARTS`
 * in dfo-apis search/models/request.py), and the floor holds only those two
 * lists (a spec id clipped to 64 characters and a measure token of at most
 * 128 per part) and integer counts per part: under 2 KB of the 8 KB cap, so
 * it needs no check.
 */

import { fitsProps, MAX_LIST_IDS, MEASURE_PATTERN, NO_ID } from '../events/limits.ts';
import {
    type DeclinedReason,
    hasDefiniteSpec,
    type HydratedPart,
    type IdentityBinding,
    knownPart,
    type OperationVerb,
    type Resolution,
    type ResolveResponse,
    type Spec,
    type SpecIdentity,
} from './types.ts';
import { statVarsUnreadable } from './view.ts';
import type { HandoffTrigger } from './studioHandoff.ts';

/** How many entity terms a refused part keeps. */
export const EVENT_SAMPLE = 3;
const MAX_QUERY = 500;
const MAX_TERM = 100;
const MAX_SPEC_ID = 64;
// The export's token rule takes at most 128 characters.
const MAX_DCID = 128;

type Rung = 'full' | 'sampled' | 'minimal' | 'floor';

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

/** The useSearchRun callback that posted an edit. `replay` is a permalink's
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

/** The engine's own verdict on an answer: a resolution's `status`, else its
 *  `kind`. dfo-apis logs the same value on its `resolve` line. */
export type SearchOutcome = Resolution['status'] | 'catalogue' | 'declined';

export const searchOutcome = (response: ResolveResponse): SearchOutcome =>
    response.kind === 'resolution' ? response.status : response.kind;

/** What every event of one post carries. `post` is 0 for the base run and
 *  counts up for each edit post of the same `searchId`. `hidden` marks a post
 *  whose page was hidden while it was in flight. */
export type SearchRunProps = {
    searchId: string;
    post: number;
    source: SearchSource;
    edited: boolean;
    editKind?: EditKind;
    traceId: string | null;
    /** Client time from the post's start to this event. */
    ms: number;
    hidden?: true;
};

/** A settled post's own fields, kept on every rung of the fit. */
export type SearchSettleProps = SearchRunProps & {
    outcome: SearchOutcome;
    /** The engine's `done.elapsed_ms`, trailing observation reads included. */
    engineMs: number;
    /** The engine's `timing_ms.by_step`; dropped on the floor rung. */
    byStep?: Record<string, number>;
    /** The soft deadline cut the run short; its unfinished parts read as no_data. */
    timedOut: boolean;
};

export type SearchEventProps = Partial<SearchSettleProps> & {
    query: string;
    edited: boolean;
    kind: ResolveResponse['kind'];
    reason: DeclinedReason | null;
    operations: OperationVerb[];
    /** Studio seeds stored by a handoff click. */
    seeds?: number;
    /** What started a Studio handoff. */
    trigger?: HandoffTrigger;
    /** The search API router's studio probability behind a routed handoff;
     *  null when the route came from the question read. */
    probability?: number | null;
    /** Set when the event had to drop to its minimal form or the floor. */
    truncated?: true;
    /** The spec id of each resolved part, in order; flat so the export can keep it. */
    specIds: string[];
    /** The measure each resolved part asked for (see `measureToken`), one per entry of
     *  `specIds` in the same order; `-` for a part with no measure to name. */
    measures: string[];
    /** One entry per entry of `specIds`, in the same order, which names its spec. */
    resolved: ({
        statVarCount: number;
        entityCount: number;
        sources?: string[];
        sourceCount: number;
    } & Partial<AskedFor>)[];
    refused: {
        variableText: string | null;
        status: string;
        reason: string | null;
        entityTerms: string[];
    }[];
};

type AskedFor = {
    measure: SpecIdentity['shape'];
    filters: Record<string, string | string[] | Sampled>;
    entities: Record<string, Partial<PlaceRole> & { count: number }>;
    window: SpecIdentity['requested_window'];
    facets: NonNullable<SpecIdentity['facets']> | Record<string, never>;
};

/** A set-valued slot with more refs than EVENT_SAMPLE. */
type Sampled = { sample: string[]; count: number };

type PlaceRole = {
    group: { dcid: string | null; label: string } | null;
    sample: string[];
    count: number;
};

/** One token for the measure a shape asks for, each member of the shape in a
 *  fixed place with `-` for one it leaves out, behind the kind of shape:
 *  `sv:Count_Person` for a pinned StatVar, and `schema:` plus population type,
 *  measured property, measurement qualifier, stat type and measurement
 *  denominator joined with `|`, which no dcid holds, for a described measure
 *  (`schema:FinancialFlow|amount|Nominal|measuredValue|-`). A denominator the graph holds
 *  with no dcid reads `unresolved`. Null when there is no shape or the token
 *  is over MAX_DCID, which is dropped, since a clipped token names another
 *  measure. A token the export's pattern (MEASURE_PATTERN) would reject reads
 *  `-`, so one odd dcid costs its own entry and not the whole list. */
export const measureToken = (shape: SpecIdentity['shape'] | undefined): string | null => {
    if (!shape) {
        return null;
    }

    const token =
        shape.kind === 'stat_var'
            ? `sv:${shape.id}`
            : `schema:${[
                  shape.population_type,
                  shape.measured_property,
                  shape.measurement_qualifier,
                  shape.stat_type,
                  denominatorOf(shape.measurement_denominator),
              ]
                  .map((member) => member || NO_ID)
                  .join('|')}`;

    if (token.length > MAX_DCID) {
        return null;
    }

    return MEASURE_PATTERN.test(token) ? token : NO_ID;
};

const denominatorOf = (
    denominator: Extract<
        SpecIdentity['shape'],
        { kind: 'statvar_schema' }
    >['measurement_denominator'],
): string | null => {
    if (!denominator) {
        return null;
    }

    return 'ref' in denominator ? denominator.ref : 'unresolved';
};

const sample = <T>(list: T[]): T[] => list.slice(0, EVENT_SAMPLE);

// Never ends on a high surrogate: a lone one is not valid JSON text and
// Postgres jsonb may refuse the insert.
const clip = (text: string, max: number): string => {
    const clipped = text.slice(0, max);

    return /[\uD800-\uDBFF]$/.test(clipped) && text.length > max ? clipped.slice(0, -1) : clipped;
};

const boundRef = (binding: IdentityBinding): string | string[] | null =>
    binding.state === 'set' ? binding.refs : binding.state === 'unbound' ? null : binding.ref;

// What a part asked for, from its hashed identity and its Spec's named groups: the measure, the filters
// it bound, the places per role, the window and the facets. This grows with
// the question, never with the data. An aid answer elects hundreds of
// StatVars and can span every recipient, so those expanded lists go in as
// counts and samples.
const askedFor = (
    identity: SpecIdentity | null | undefined,
    groups: Spec['entity_groups'],
): AskedFor | null => {
    if (!identity) {
        return null;
    }

    const filters: AskedFor['filters'] = {};

    for (const slot of identity.slots) {
        const ref = boundRef(slot.binding);

        if (ref !== null) {
            filters[slot.property] =
                Array.isArray(ref) && ref.length > EVENT_SAMPLE
                    ? { sample: sample(ref), count: ref.length }
                    : ref;
        }
    }

    return {
        measure: identity.shape,
        filters,
        entities: Object.fromEntries(
            Object.entries(identity.entities ?? {}).map(([role, members]) => {
                const group = groups?.[role];

                return [
                    role,
                    {
                        group: group ? { dcid: group.ref ?? null, label: group.label } : null,
                        sample: sample(members),
                        count: members.length,
                    },
                ];
            }),
        ),
        window: identity.requested_window,
        facets: identity.facets ?? {},
    };
};

export function searchEventProps({
    query,
    edited,
    kind,
    reason,
    parts,
    seeds,
    trigger,
    probability,
    run,
}: {
    query: string;
    edited: boolean;
    kind: ResolveResponse['kind'];
    reason: DeclinedReason | null;
    parts: HydratedPart[];
    /** A caller's own fields ride inside the fit, so none is added after it. */
    seeds?: number;
    /** A Studio hand-off's trigger, and its route's probability when routed. */
    trigger?: HandoffTrigger;
    probability?: number | null;
    /** A settled post's fields, or the ids a Studio hand-off carries. */
    run?: Partial<SearchSettleProps>;
}): SearchEventProps {
    const operations = [
        ...new Set(parts.flatMap((part) => (part.part?.operations ?? []).map((op) => op.verb))),
    ];
    const definite = parts.filter(hasDefiniteSpec).map((part) => part.hydratedSpec);
    const resolve = (rung: Rung) =>
        definite.map((spec) => {
            const sources: string[] = (spec.resolution?.resolved_sources ?? []).map(
                (source: { ref: string }) => source.ref,
            );

            const asked = askedFor(spec.identity, spec.entity_groups);
            const counts = {
                // The served members once settled, else the family's count;
                // none for a spec the site could not read.
                statVarCount: statVarsUnreadable(spec)
                    ? 0
                    : (spec.stat_vars?.served_count ?? spec.stat_vars?.member_count ?? 0),
                entityCount: spec.resolution?.resolved_entities?.length ?? 0,
                sourceCount: sources.length,
            };

            if (rung === 'floor') {
                return counts;
            }

            return rung === 'minimal'
                ? {
                      ...counts,
                      ...(asked && {
                          measure: asked.measure,
                          entities: Object.fromEntries(
                              Object.entries(asked.entities).map(([role, { count }]) => [
                                  role,
                                  { count },
                              ]),
                          ),
                      }),
                  }
                : {
                      ...counts,
                      ...asked,
                      sources: sources.slice(0, rung === 'full' ? undefined : EVENT_SAMPLE),
                  };
        });
    const refused = parts
        .filter((part) => part.part && part.part.status !== 'definite')
        .map((part) => {
            const known = knownPart(part.part);
            const noData = known?.status === 'no_data' ? known.no_data : undefined;

            return {
                variableText: part.variableText && clip(part.variableText, MAX_TERM),
                status: part.part!.status,
                reason:
                    noData?.reason ??
                    (known?.status === 'unsupported' ? known.unsupported.code : null),
                entityTerms: sample(noData?.entity_terms ?? []).map((term) => clip(term, MAX_TERM)),
            };
        });

    const runProps = (rung: Rung): Partial<SearchSettleProps> => {
        if (!run) {
            return {};
        }

        const { byStep, ...kept } = run;

        return rung === 'floor' || !byStep ? kept : { ...kept, byStep };
    };
    // Flat, one entry per part and bounded by the API's six parts, so they stay on every
    // rung. The nested `resolved` is not exported, so the export reads these.
    const specIds = definite.map((spec) => clip(spec.spec_id, MAX_SPEC_ID)).slice(0, MAX_LIST_IDS);
    const measures = definite
        .map((spec) => measureToken(spec.identity?.shape) ?? NO_ID)
        .slice(0, MAX_LIST_IDS);
    const props = (rung: Rung): SearchEventProps => ({
        ...runProps(rung),
        query: rung === 'floor' ? '' : clip(query, MAX_QUERY),
        edited,
        kind,
        reason,
        operations,
        ...(seeds !== undefined && { seeds }),
        ...(trigger && { trigger }),
        ...(probability !== undefined && { probability }),
        ...(rung === 'minimal' || rung === 'floor' ? { truncated: true as const } : {}),
        specIds,
        measures,
        resolved: resolve(rung),
        refused: rung === 'floor' ? [] : refused,
    });

    for (const rung of ['full', 'sampled', 'minimal'] as const) {
        const candidate = props(rung);

        if (fitsProps(candidate)) {
            return candidate;
        }
    }

    return props('floor');
}

/** A settled search is `search.query` when it answered: a part resolved, or
 *  the catalogue answered. Anything else, a declined question included, is
 *  `search.empty`, the data-gap signal. */
export const searchEventName = (props: SearchEventProps): 'search.query' | 'search.empty' =>
    props.resolved.length > 0 || props.kind === 'catalogue' ? 'search.query' : 'search.empty';

/** The events one post can end on, and the abandon a hidden page sends. */
export type SearchPostEventName =
    'search.query' | 'search.empty' | 'search.edit' | 'search.error' | 'search.abandon';

/** Why a post ended in flight: the page was hidden, a newer post or the
 *  starting point replaced it, the reader reset the page, or the reader
 *  navigated away and the search unmounted. */
export type AbandonReason = 'hidden' | 'superseded' | 'reset' | 'left';

/** The fields of the engine's `done` event a settle reads. */
export type SearchDone = { trace_id: string; elapsed_ms: number; timed_out: boolean };

/** A failure as the stream reports it: a problem-details `code`, the HTTP
 *  `status`, and the `trace_id` when the engine sent one. */
export type SearchFailure = {
    code?: string | null;
    status?: number | null;
    traceId?: string | null;
};

export type SearchPostTracker = ReturnType<typeof searchPostTracker>;

/**
 * The usage events of one post: a base run (`post` 0) or one edit post.
 * The post ends exactly once, on the first of `settle`, `fail` or `abandon`;
 * every later call is a no-op, so a stream's trailing events, a late abort
 * or a second hide cannot send a second terminal event. `hide` sends one
 * `search.abandon` with reason `hidden` while the post is in flight and marks
 * the post's later terminal event `hidden: true`.
 */
export function searchPostTracker(
    post: {
        searchId: string;
        post: number;
        source: SearchSource;
        editKind: EditKind | null;
        query: string;
        /** The page the post started on; a `left` abandon runs after the URL has changed. */
        page: string;
    },
    {
        emit,
        now,
    }: {
        emit: (name: SearchPostEventName, props: Record<string, unknown>, page: string) => void;
        now: () => number;
    },
) {
    const startedAt = now();
    const edited = post.post > 0;
    let ended = false;
    let hidden = false;
    let traceId: string | null = null;
    let step: string | null = null;

    const runProps = (): SearchRunProps => ({
        searchId: post.searchId,
        post: post.post,
        source: post.source,
        edited,
        ...(post.editKind && { editKind: post.editKind }),
        traceId,
        ms: Math.round(now() - startedAt),
        ...(hidden && { hidden: true as const }),
    });
    const end = (): boolean => {
        if (ended) {
            return false;
        }

        ended = true;

        return true;
    };

    const fail = ({ code, status, traceId: failedTrace }: SearchFailure) => {
        if (!end()) {
            return;
        }

        traceId = failedTrace ?? traceId;
        emit(
            'search.error',
            {
                ...runProps(),
                query: clip(post.query, MAX_QUERY),
                error: code ?? (status != null ? String(status) : 'stream'),
                ...(status != null && { status }),
            },
            post.page,
        );
    };

    return {
        /** The last pipeline step the post reached, for an abandon. */
        step(name: string) {
            step = name;
        },
        /** The answer landed: its trace id joins any later error or abandon. */
        respond(response: ResolveResponse) {
            traceId = response.diagnostics.trace_id;
        },
        /** `response` and `parts` are the post's own answer with `done`
         *  applied. A post whose stream ended with no answer is an error. */
        settle({
            response,
            parts,
            done,
        }: {
            response: ResolveResponse | null;
            parts: HydratedPart[];
            done: SearchDone;
        }) {
            if (!response) {
                fail({ code: 'no_response', traceId: done.trace_id });

                return;
            }

            if (!end()) {
                return;
            }

            traceId = done.trace_id;

            const byStep = response.diagnostics.timing_ms?.by_step;
            const props = searchEventProps({
                query: post.query,
                edited,
                kind: response.kind,
                reason: response.kind === 'declined' ? response.reason : null,
                parts,
                run: {
                    ...runProps(),
                    outcome: searchOutcome(response),
                    engineMs: done.elapsed_ms,
                    ...(byStep && { byStep }),
                    timedOut: done.timed_out,
                },
            });

            emit(edited ? 'search.edit' : searchEventName(props), props, post.page);
        },
        fail,
        abandon(reason: Exclude<AbandonReason, 'hidden'>) {
            if (!end()) {
                return;
            }

            emit('search.abandon', { ...runProps(), reason, step }, post.page);
        },
        hide() {
            if (ended || hidden) {
                return;
            }

            emit('search.abandon', { ...runProps(), reason: 'hidden', step }, post.page);
            hidden = true;
        },
    };
}

/** The search and the trace behind the answer on screen, null for each
 *  before a search and on the starting point. */
export type SearchIds = { searchId: string | null; traceId: string | null };

/**
 * Starts a visitor's action on the answer on screen: reads the ids now and
 * returns the sender of its `search.action`. A share or a download sends
 * once its request lands, when a newer search may be on screen, and the
 * event still names the search the visitor acted on, and the page it was on.
 */
export function startSearchAction<TAction extends object>(
    searchIds: () => SearchIds,
    emit: (name: 'search.action', props: Record<string, unknown>, page: string) => void,
    page: string,
): (action: TAction) => void {
    const ids = searchIds();

    return (action) => emit('search.action', { ...ids, ...action }, page);
}
