/**
 * Search contract types for the site.
 *
 * The wire types come from `@developmentfinance/client/wire`, generated from the API's served
 * OpenAPI document; this file re-exports the ones the site names and builds three kinds of type on
 * top of them:
 *
 * - the page shapes `searchClient.normalizeResponse` produces (`Spec`, `Part`, `CandidateSet`,
 *   `NoData`, `Resolution`), where every nested wire Spec is flattened;
 * - the SSE stream payloads the OpenAPI document does not describe (`Frame`, `LateDepartures`);
 * - the client-only run state (`PartPhase`, `HydratedPart`, `ExpectedPart`).
 *
 * String enums on the wire are open unions, so a value the server adds still typechecks. `Known`
 * closes one where the site writes a value; code that reads one handles the unknown case.
 */

import { PART_STATUSES, type SourceReason } from '@developmentfinance/client/types';
import type * as wire from '@developmentfinance/client/wire';

/** The closed part of an open wire enum, holding the values this release names and omitting the
 *  `string` tail a newer server may fill. */
export type Known<T> = T extends string ? (string extends T ? never : T) : T;

/** True when `key` is one of `map`'s own keys, which narrows an open wire value to the closed
 *  set a site map covers. */
export function hasKey<K extends string>(map: Record<K, unknown>, key: string): key is K {
    return Object.hasOwn(map, key);
}

/** `T` without null and undefined. `NonNullable` intersects with `{}`, which folds an open enum's
 *  literals into its `string & {}` tail. */
type Present<T> = Exclude<T, null | undefined>;

// ---------------------------------------------------------------------------
// Wire types, as generated
// ---------------------------------------------------------------------------

export type {
    Assumption,
    BaseIdentity,
    CatalogueAnswer,
    ConversionCurrency,
    DeclinedAnswer,
    Departure,
    EntityGroup,
    EntityOptions,
    GraphRef,
    IdentityUnitRequest,
    MeasureAxisValue,
    NoDataDenominator,
    NoDataOption,
    ObservationSeries,
    ObservationsOmission,
    OpenConstraintAxisFact,
    ParsedPart,
    ProvenanceRef,
    RelatedMeasure,
    ResubmitParsedEntry as DatasetParsedEntry,
    ParsedEntity as ParsedPartEntity,
    RequestedOperation as Operation,
    RoleAxis,
    SentenceToken,
    Shape,
    Slot,
    SlotOption,
    SlotOptions,
    SpecAlternativeMeasure,
    SpecObservations,
    TimeWindow,
    UnitAlternative,
    UnitConversion,
    Warning,
} from '@developmentfinance/client/wire';

/** The three outcomes a part with data to show can carry. */
export type ResolveStatus = Exclude<wire.KnownPart['status'], 'unsupported'>;

/** The flat role a resolved entity plays: the subject role or a flow direction. */
export type EntityRoleKey = wire.ResolvedEntity['role'];

/** Who the data on a provenance comes from: the Observatory, Data Commons by Google, or the UN
 *  System Data Commons. */
export type DataCommonsRef = wire.DataCommonsRef;

/** The fixed slot-grammar axes. */
export type SlotAxis = wire.SlotKey['axis'];

/** Why a part offers a Spec as one of its candidates. */
export type CandidateBasis = Present<wire.ResolvedSpec['basis']>;

/** Why a facet axis holds its value. */
export type FacetBasis = wire.ResolvedFacet['basis'];

/** What one party of a flow is beside the other parties on its side. */
export type PartyKind = Present<wire.SeriesEntityRef['party_kind']>;

/** A Spec's coverage, one of the exact, breadth and bare forms. */
export type Coverage = wire.ResolvedSpec['coverage'];

/** Why a definite Spec's observations were withheld; doubles as the paired warning's code.
 *  The pinned wire type leaves `withdrawal_check_failed` out. */
export type ObservationsOmissionReason =
    wire.ObservationsOmission['reason'] | 'withdrawal_check_failed';

/** What a question asked of a part's data beyond showing it. */
export type OperationVerb = wire.RequestedOperation['verb'];

/** Why a question was declined. */
export type DeclinedReason = wire.DeclinedAnswer['reason'];

/** Which candidate universe the options door enumerates for a place role. */
export type PlaceOptionsScope = Present<Known<wire.OptionsFor['scope']>>;

/** What an assumption fills: a corrected name, a declared default, an open flow role, or the place
 *  scope. */
export type AssumptionKind = Known<wire.Assumption['kind']>;

/** The block of the answer a sentence token belongs to. */
export type SentenceSegment = Present<wire.SentenceToken['segment']>;

/** Why a no_data outcome was returned. */
export type NoDataReason = wire.NoData['reason'];

/** Which availability gate a no_data outcome's `flagged_match` or `alternate_match` failed. */
export type NoDataGate = Present<wire.NoData['gate']>;

// ---------------------------------------------------------------------------
// Identity
// ---------------------------------------------------------------------------

/** The identity a dataset_resubmit entry edits and posts back. */
export type SpecIdentity = wire.BaseIdentity;

/** One what/how slot's binding state inside an identity. */
export type IdentityBinding = wire.IdentitySlot['binding'];

/** The sparse facet map of an identity, keyed by facet axis. */
export type IdentityFacets = Present<wire.BaseIdentity['facets']>;

/** The binding the site writes on each facet axis. Every facet carries a provenance, so
 *  `provenance` takes declared refs only; `measurementMethod` and `unit` also take a null ref, and
 *  `unit` alone takes the request form. The wire keys `IdentityFacets` by string and takes any of
 *  these on any axis. */
export type IdentityFacetBinding = {
    provenance: IdentityFacetRefBinding;
    measurementMethod: IdentityFacetRefBinding | wire.IdentityFacetValueAbsent;
    unit: IdentityFacetRefBinding | wire.IdentityFacetValueAbsent | wire.IdentityFacetValueRequest;
};

/** The facet axes an identity binds. */
export type IdentityFacetAxis = keyof IdentityFacetBinding;

/** A facet axis bound to declared values. */
export type IdentityFacetRefBinding = wire.IdentityBindingValue | wire.IdentityBindingSet;

/** An identity's requested window: every year, the latest year, or a range. */
export type IdentityWindow = wire.BaseIdentity['requested_window'];

/** What a part's question asked of its measure and window, and the datasets and organisations
 *  it excluded (`PartAsked`). The vendored client does not declare it, so the page types it here.
 *  The page posts it back as the API gave it and never builds one. */
export type PartAsked = {
    measure?: { axis: string; value: string; kind: 'named' | 'elected' | (string & {}) }[];
    window: 'named' | 'latest' | 'all' | (string & {});
    excluded_datasets?: string[];
    exclusions?: {
        phrase: string;
        organisations?: { name: string; parties: string[] }[];
        idle_spec_id?: string | null;
    }[];
};

/** The answer a part was first given, before a switch to another source rebuilt it
 *  (`PartOrigin`). The API writes it into every entry that keeps it; the page posts it as
 *  received. */
export type PartOrigin = {
    identity: wire.BaseIdentity;
    entity_groups?: Record<string, wire.EntityGroup> | null;
    assumptions?: wire.Assumption[];
    asked: PartAsked;
    publishers?: { ref: string; label: string }[];
    /** the spec_ids the origin's listed sources answer */
    offers?: string[];
};

/** The members an entry carries that the vendored client does not declare: the part's origin, its
 *  question's asked, and the provenances its sources exclude. */
type EntryCarried = {
    origin?: PartOrigin | null;
    asked?: PartAsked | null;
    excluded_sources?: string[];
};

/** A dataset_resubmit identity entry. */
export type DatasetIdentityEntry = wire.ResubmitIdentityEntry & EntryCarried;

/** One candidate of a candidates entry, with the asked of its reading. */
export type DatasetCandidateIdentity = wire.ResubmitCandidate & { asked?: PartAsked | null };

/** A dataset_resubmit candidates entry. */
export type DatasetCandidatesEntry = Omit<wire.ResubmitCandidatesEntry, 'candidates'> & {
    candidates: DatasetCandidateIdentity[];
    excluded_sources?: string[];
};

/** A dataset_resubmit placeholder entry, with the origin and excluded sources of a no_data part. */
export type DatasetPlaceholderEntry = wire.ResubmitPlaceholderEntry & Omit<EntryCarried, 'asked'>;

/** One dataset_resubmit entry. */
export type DatasetResubmitEntry =
    | DatasetIdentityEntry
    | DatasetCandidatesEntry
    | DatasetPlaceholderEntry
    | wire.ResubmitParsedEntry;

/** A complete dataset_resubmit input, as the API builds it for a source row. */
export type DatasetResubmitRequest = Omit<wire.DatasetResubmitInput, 'entries'> & {
    entries: DatasetResubmitEntry[];
};

// ---------------------------------------------------------------------------
// Page shapes (searchClient.normalizeResponse's output)
// ---------------------------------------------------------------------------

/**
 * A wire Spec flattened by `searchClient.flattenSpec`. `resolved` is spread flat, with `spec_id`,
 * the trace again as `resolution`, the definition's `identity`, and the `definition` itself (the
 * Datasets API mints unregistered specs from it). Specs nested in `equivalent_readings` stay in
 * the wire form.
 */
export type Spec = Omit<wire.ResolvedSpec, 'facet_options' | 'headline'> & {
    headline?: SpecHeadline | null;
    spec_id: string;
    resolution: wire.ResolutionTrace;
    identity: SpecIdentity | null;
    definition: wire.SpecDefinition | null;
    facet_options?: FacetOptionsEntry[];
};

/** The series a `latest` answer holds with no value in the headline's year, how many and the span of
 *  their own latest years. Absent from the headline when every series holds the year. */
export type MissingYear = { series: number; start_year: number; end_year: number };

/** A spec's headline, with `missing_year` which the generated wire type lacks. */
export type SpecHeadline = NonNullable<wire.ResolvedSpec['headline']> & {
    missing_year?: MissingYear | null;
};

/** One facet axis's options as the page holds them. The stream's `facet_options` event sends no
 *  `source`. */
export type FacetOptionsEntry = Omit<wire.FacetOptions, 'source'>;

/**
 * A wire Spec `flattenSpec` could not read, because its `stat_vars` is not the wire's shape or it
 * lacks the definition/resolved split. It carries its `spec_id` and whichever page Spec members the body
 * held, so the page shows a failure state in its place.
 */
export type UnreadableSpec = Pick<Spec, 'spec_id'> &
    Partial<Omit<Spec, 'spec_id' | 'stat_vars'>> & {
        stat_vars_unreadable: true;
        /** the raw value that failed to read, when the body held one */
        stat_vars?: unknown;
    };

/** A Spec as a part holds it: read, or flagged unreadable. `statVarsUnreadable` tells them
 *  apart. */
export type PartSpec = Spec | UnreadableSpec;

/** A spec as the view helpers read it: a part's spec, read or unreadable, or a copy holding only
 *  the members its caller has. Any member may be absent, so each reader checks the ones it names.
 *  An unreadable spec's `stat_vars` reads as `unknown` until `statVarsUnreadable` rules it
 *  out. */
export type SpecReading = Partial<Spec> | UnreadableSpec;

/** True when searchClient.flattenSpec could not read this spec, because its `stat_vars`
 *  is not the wire's ResolvedStatVars object shape or it lacks the
 *  definition/resolved split, and logged the raw value to the
 *  console at parse time. A card reading this spec's variable label should
 *  show a failure state. */
export function statVarsUnreadable(spec: SpecReading | null | undefined): spec is UnreadableSpec {
    return !!spec && 'stat_vars_unreadable' in spec;
}

/** What the page renders of a catalogue or declined answer. The starting
 *  point the page shows from its own catalogue carries only these. */
export type PartlessAnswer =
    | Pick<wire.CatalogueAnswer, 'kind' | 'scope'>
    | Pick<wire.DeclinedAnswer, 'kind' | 'reason' | 'scope'>;

/** A set of competing Specs, each flattened. */
type CandidateSet = Omit<wire.CandidateSet, 'specs'> & { specs: PartSpec[] };

/** A no_data outcome with its nearest, flagged and alternate Specs flattened. */
export type NoData = Omit<wire.NoData, 'nearest_real' | 'flagged_match' | 'alternate_match'> & {
    nearest_real?: PartSpec[] | null;
    flagged_match?: PartSpec | null;
    alternate_match?: PartSpec | null;
};

/** The members `searchClient.flattenPart` defaults when the wire omits them. */
type PartDefaults = {
    restatement: wire.ParsedPart | null;
    operations: wire.RequestedOperation[];
    warnings: wire.Warning[];
    departures: wire.Departure[];
};

/** One other dataset that answers the part's question. The vendored client does not declare the
 *  field, so the page types it here. `input` is the complete resolve input to post as it stands. */
export type DatasetOption = {
    dataset: { ref: string; label: string };
    measure_label: string;
    measure_differs: boolean;
    years: number[];
    input: DatasetResubmitRequest;
};

/** The first and last year a source holds for a part's question (`PartSourceYears`). */
export type PartSourceYears = { first: number; last: number };

/** The kind of a source row: `equivalent` and `same_series` as below, and `default`, the row
 *  whose request returns the part to its default source. */
export type PartSourceKind = 'equivalent' | 'same_series' | 'default';

/** Why a greyed source row offers no request: the reasons the vendored client names, so a
 *  reason it adds fails the typecheck of every map keyed by this type. */
export type SourceGreyReason = Known<SourceReason>;

/** Every `SourceGreyReason`, for tests that walk them. */
export const SOURCE_GREY_REASONS = [
    'source_excluded',
    'role_not_published',
    'no_counterpart',
    'not_declared',
    'measure_not_published',
    'facet_not_available',
    'no_data',
    'mint_failed',
] as const satisfies readonly SourceGreyReason[];

/** One source of a part's answer (`PartSource`): a dataset declared to publish the quantity the
 *  first answer showed (`equivalent`), or another publisher of the answer's own StatVars
 *  (`same_series`). The vendored client does not declare it, so the page types it here. `request`
 *  is the complete resolve input to post as it stands; the current row and a greyed row carry
 *  none. `reason` and `caveats` are machine codes (`sourceReasonLabel`, `sourceCaveatLabel`). */
export type PartSource = {
    key: string;
    label: string;
    kind: PartSourceKind;
    current: boolean;
    status: 'offered' | 'greyed';
    reason?: string | null;
    measure_label?: string | null;
    measure_differs: boolean;
    years?: PartSourceYears | null;
    series?: number | null;
    caveats?: string[] | null;
    request?: DatasetResubmitRequest | null;
};

/** One entry of the stream's provenance `facet_options` event `sources` (`PartSources`): the
 *  complete list for the part at `part_index`. The event's `spec_id` names the Spec the part
 *  answers with. */
export type PartSources = { part_index: number; sources: PartSource[] };

/** Members the API sends on a part that the vendored client does not declare. `sources` is absent
 *  or empty when the part lists no source. `dataset_options` is the API's `dataset_options` shape
 *  of the same menu; delete it with that field. `entry` is the dataset_resubmit entry that
 *  reproduces the part, which every edit starts from; null for a part with no variable text (an
 *  empty query's) and for one whose entry breaks a bound of the door. `asked` and `origin` are
 *  the part's own, which its entry already carries. */
type PartExtras = {
    sources?: PartSource[] | null;
    dataset_options?: DatasetOption[] | null;
    entry?: DatasetResubmitEntry | null;
    asked?: PartAsked | null;
    origin?: PartOrigin | null;
};

type PagePart<TPart, TPayload> = Omit<TPart, keyof PartDefaults | keyof TPayload> &
    PartDefaults &
    PartExtras &
    TPayload;

type DefinitePart = PagePart<wire.DefinitePart, { spec: PartSpec }>;
/** `reading_entries` is the ready identity entry that picks each shown reading, keyed by its
 *  spec_id; absent where the part has no entry. */
export type CandidatesPart = PagePart<
    wire.CandidatesPart,
    { candidates: CandidateSet; reading_entries?: Record<string, DatasetIdentityEntry> }
>;
export type NoDataPart = PagePart<wire.NoDataPart, { no_data: NoData }>;
type UnsupportedPart = PagePart<wire.UnsupportedPart, object>;

/** A part whose status this release knows; its `status` narrows it. */
type KnownPart = DefinitePart | CandidatesPart | NoDataPart | UnsupportedPart;

/** A part whose status this release does not know. Its members pass through, with the defaults
 *  `flattenPart` gives every part. Every part the API sends carries `variable_text`, so the page
 *  reads it as on a known part. */
type UnknownPart = wire.UnknownPart & { variable_text?: string | null } & PartDefaults & PartExtras;

/** One part of a resolution after normalisation. `isKnownPart` separates an unknown part before
 *  a switch on `status`. */
export type Part = KnownPart | UnknownPart;

const KNOWN_PART_STATUSES: ReadonlySet<string> = new Set(PART_STATUSES);

/** True for a part whose status this release knows, which then narrows on `status`. */
export function isKnownPart(part: Part): part is KnownPart {
    return KNOWN_PART_STATUSES.has(part.status);
}

/** The part as a known part; null for no part, or for one whose status this release does not
 *  know. */
export function knownPart(part: Part | null | undefined): KnownPart | null {
    return part && isKnownPart(part) ? part : null;
}

/** A resolution with its parts normalised, and its `route` as `searchClient.normalizeResponse`
 *  reads it: absent when the body held none or an unreadable one. */
export type Resolution = Omit<wire.Resolution, 'parts' | 'route'> & {
    parts: Part[];
    route?: StudioRoute;
};

/** Every resolve response body after normalisation, discriminated on `kind`. A raw-text run
 *  that opted in to Studio routing may carry the router's `route`. */
export type ResolveResponse = (Resolution | wire.CatalogueAnswer | wire.DeclinedAnswer) & {
    route?: StudioRoute;
};

// ---------------------------------------------------------------------------
// Stream payloads, hand-written because the OpenAPI document does not describe the SSE stream
// ---------------------------------------------------------------------------

/** The search API's verdict that a raw-text question belongs in Studio, on a run that sent
 *  `studio_routing: true`. `auto` ends the run as a `requires_analysis` decline. `offer` arrives
 *  as an early `route` frame and the run goes on. `probability` is the router's studio
 *  probability, null when the route came from the question read's own `requires_analysis`. */
export type StudioRoute = {
    target: 'studio';
    mode: 'auto' | 'offer';
    probability: number | null;
};

/** Departures the stream's `done` event adds to one part. They are facts that depend on the
 *  observations read, which arrive after `response`. A folded part and the part it folded into
 *  share a spec_id, so `part_index` names the part and `spec_id` confirms it holds that part's
 *  spec. */
export interface LateDepartures {
    part_index: number;
    spec_id: string;
    departures: wire.Departure[];
}

/** Who stated a frame field: the caller, the extraction model, a code reader over the request's
 *  words, the quantity read's model over the variable phrase, or the default the question left
 *  in place. */
type FrameStatedBy = 'caller' | 'extraction' | 'reader' | 'model' | 'default';

/** A frame value and who stated it. */
interface FrameStated<T> {
    value: T;
    stated_by: FrameStatedBy;
}

/** One place the part names, keyed by the request's text for it. */
interface FramePlace {
    /** the request's text for the place, or the dcid on the dataset_resubmit door */
    name: string;
    stated_by: FrameStatedBy;
    /** `both` is a place put on both axes, as a self-flow; `undirected` a place named with no
     *  axis */
    direction: 'origin' | 'destination' | 'both' | 'undirected';
    /** whether the request's words give the place its direction. A role read off the measure,
     *  as in a possessive, states none */
    direction_stated: boolean;
    /** its members each as their own place, or the default, which is the set's node where it
     *  has one and its members otherwise */
    reading: 'default' | 'members';
    /** the dcid the caller pinned for the place, when it gave one */
    pin?: string | null;
    /** the places the name stands for under its reading, once resolved; empty before place
     *  resolution and for a name that did not resolve */
    dcids: string[];
}

/** One data source a part names or excludes, as its words, a reference, or both. */
interface FrameSourceMention {
    text?: string | null;
    ref?: string | null;
    polarity: 'include' | 'exclude';
}

/** The codes the part's words match in one recalled vocabulary. */
interface FrameVocabularyCodes {
    /** the vocabulary's constraint properties, sorted */
    vocabulary: string[];
    /** the code dcids matched, in match order */
    codes: string[];
}

/** The value a constraint slot takes where the question names none. */
interface FrameSlotDefault {
    property: string;
    value: string;
    stated_by: 'default';
}

/** What the part measures, as the recalled vocabularies read its words. */
interface FrameMeasure {
    codes: FrameStated<FrameVocabularyCodes[]>;
    /** the measure class a word names (prevalence, incidence, mortality) */
    measure_class?: FrameStated<string> | null;
    /** the statType: measuredValue unless a measure word states another */
    stat_type: FrameStated<string>;
    /** the qualifier phrases the door dropped from the variable */
    dropped: FrameStated<string[]>;
    /** the declared default of each constraint slot the recalled shapes hold */
    slot_defaults: FrameSlotDefault[];
}

/** The form the part asks its measure in. */
interface FrameNormalisation {
    /** the normalisations the words name, sorted; "level" when they name none */
    form: FrameStated<string[]>;
    /** the denominator the words name, as the quantity read chose it, either a base the eligible
     *  shapes divide by under its graph name or else the words that name it; null when the
     *  words name none */
    denominator?: FrameStated<string> | null;
}

/** Something the frame could not settle, with its possible readings. direction: a place named
 *  with no axis on a question a recalled shape gives roles; span: words that match two or more
 *  codes, or a code and a measure value; group_reading: a set holding both a node and members,
 *  read by default. */
interface FrameUnresolved {
    kind: 'direction' | 'span' | 'group_reading';
    /** the place name or the words */
    subject: string;
    readings: string[];
}

/** What one part asks, carried by the stream's `frame` event. `measure`, `normalisation` and
 *  `unresolved` are set after recall. The dataset_resubmit door builds no frame. */
export interface Frame {
    variable: FrameStated<string>;
    places: FramePlace[];
    /** every year the data holds, the latest year, or a window of years */
    window: FrameStated<'all' | 'latest' | wire.TimeWindow>;
    /** the unit phrase the question states */
    unit?: FrameStated<string | wire.IdentityUnitRequest> | null;
    sources?: FrameStated<FrameSourceMention[]> | null;
    operations: FrameStated<wire.RequestedOperation[]>;
    /** the flow axes asked member by member, sorted */
    open_roles: FrameStated<wire.RoleAxis[]>;
    /** the measurementQualifier the words name; no value stated by "default" reads the
     *  dataset's declared default reading. The stream omits a null value, so `value` is absent
     *  then. */
    price_basis: { value?: string | null; stated_by: FrameStatedBy };
    measure?: FrameMeasure | null;
    normalisation?: FrameNormalisation | null;
    unresolved: FrameUnresolved[];
}

// ---------------------------------------------------------------------------
// Per-part run state (client-side only; never on the wire). One resolve run
// holds N parts in query order, each streaming, editing, and erroring on its
// own. See useSearchRun.ts's top doc comment for how these compose.
// ---------------------------------------------------------------------------

/** One part's own loading lifecycle within a run: 'loading' while its content
 *  is unresolved (the initial run hasn't reached `done` yet) or an edit
 *  targeting it is in flight; 'done' once that window closes; 'error' on a
 *  transport failure scoped to that part's own stream (a resubmit that never
 *  got a response). An edit that resolved to no_data/candidates sets
 *  `editError` on an otherwise still-'done' part instead. */
export type PartPhase = 'loading' | 'done' | 'error';

/** One entry per part, in query order. Index always equals wire part
 *  position. Nothing filters or reorders this list. `part` is null until the
 *  run's `response` event lands for this index, or stays null for a rejected
 *  edit (the previous content stays under the old `part`/`hydratedSpec`,
 *  with `editError` set instead of a replacement). */
export interface HydratedPart {
    index: number;
    /** Most edits leave it unchanged, but a typed `what` edit lands a new
     *  phrase here; permalink replay's guard uses the BASE run's own phrase
     *  instead (never this field), since a chain of edits would otherwise
     *  drift the guard from the phrase a reload reproduces. */
    variableText: string | null;
    part: Part | null;
    /** `part.spec` with its trailing observations/facet_options merged in;
     *  populated only when `part.status === 'definite'`. */
    hydratedSpec: PartSpec | null;
    /** The rows a snapshot saved of this part, null until they land. Absent
     *  for live data, and once the snapshot's version cannot be read. */
    captured?: Spec['observations'];
    /** True while this part's hydrated spec exists, its `observations` is
     *  still null, and one of the run's streams is open (the base run is
     *  loading, or an edit post is in flight): "the observations have not
     *  arrived yet". Distinct from an empty result, whose observations are
     *  null with every stream closed, the case that must still reach the
     *  omission copy once the engine has settled. */
    observationsPending: boolean;
    phase: PartPhase;
    /** set when an edit targeting this part resolved to no_data/candidates.
     *  The block keeps its previous content and shows this message instead
     *  of a page-level banner. Cleared on the part's next successful edit,
     *  or by a fresh raw_text run. */
    editError: string | null;
}

/** A definite part whose spec has landed. */
export type DefiniteHydratedPart = HydratedPart & { hydratedSpec: PartSpec };

/** True for a definite part whose spec has landed. */
export function hasDefiniteSpec(part: HydratedPart): part is DefiniteHydratedPart {
    return part.part?.status === 'definite' && part.hydratedSpec != null;
}

/** The named skeleton list a run seeds from the `interpretation` event,
 *  before any part has its own content, sized to `expected_results`, in
 *  query order. Reset (and re-derived from the confirmed `parts`) once the
 *  `response` event lands, so a `variables_clamped` request still lines up. */
export interface ExpectedPart {
    index: number;
    variableText: string;
}
