/**
 * The v2 wire the site reads: route 4's request and answer
 * (`POST /v2/search/resolve`), its five stream events, route 7's option page
 * (`GET /v2/datasets/{id}/options`), version refs, jobs, files, route 11's
 * rows and components. Mirrored by hand from dfo-apis's v2 contract
 * (`src/dfo_apis/v2/openapi.json`), with the contract's schema names and
 * member names. test/fixtures.test.ts checks every member set and value set
 * here against the contract, and test/fixtureTypes.ts checks the generated
 * v2 fixtures against these types.
 *
 * A response omits a member that has no value, so every optional member is
 * absent, never null, unless the contract allows null.
 *
 * An enumeration the contract leaves open (answer status, warning severity,
 * retention, file state, node kind, component kind) is typed as its known
 * values or any other string, `(string & {})`; each type says how the
 * contract reads a value the client does not know.
 *
 * No runtime code, so `node --test` imports it directly.
 */

import type { ComponentView } from '../../components/client.ts';
import type { LayoutCard } from '../../components/pageLayout.ts';
import type { DescriptionUnit } from '../../studio/description.ts';
import type { YearSpan } from '../../yearSpans.ts';

/** A graph node id (dcid). */
export type NodeId = string;

/** A release id: 64 lowercase hex digits. */
export type ReleaseId = string;

/** A dataset id: `spec_` and 32 lowercase hex digits. */
export type SpecId = string;

/** A dataset id where an old id is accepted: a SpecId, or `ops_` and 32
 *  lowercase hex digits. */
export type DatasetOrOldId = string;

/** A version id: `cv_` and 32 lowercase hex digits. */
export type VersionId = string;

/** A job id: `job_` and a 26-character ULID. */
export type JobId = string;

/** A component id: `comp_` and a 26-character ULID. */
export type ComponentId = string;

/** Any string outside a known set, kept apart from the set's literals so
 *  editors still offer them. */
type OtherString = string & {};

/** What a caller does about a refusal or a problem. */
export type Action = 'retry' | 'fix' | 'stop';

export type DatasetRef = {
    id: SpecId;
    href: string;
};

export type LabelledNode = {
    id: NodeId;
    label: string;
};

export type Licence = {
    label: string;
    url: string;
};

/** How much a warning weighs. A severity the client does not know reads as
 *  `warn`. */
export type WarningSeverity = 'info' | 'warn' | 'degraded' | OtherString;

export type Warning = {
    code: string;
    severity: WarningSeverity;
    detail?: string;
    /** The values the warning names, by its code (the contract's
     *  `x-warning-codes`): `{ members: LabelledNode[] }` for those of an
     *  answer's groups and series. `detail` says them in words. */
    params?: Record<string, unknown>;
    /** The dataset the warning is about, where it is about one. */
    dataset?: DatasetRef;
    /** Of a derived version, the names of its inputs the warning comes from.
     *  Absent where it is of the version's own build. */
    inputs?: string[];
};

/** A follow-up request by its method and href. A POST or PATCH carries
 *  exactly one of `body`, sent as it is, and `body_schema`, which makes it a
 *  template whose body the caller writes to the named request schema (under
 *  the contract's `components/schemas`, such as `DatasetCreateRequest`). A
 *  GET or DELETE carries neither. The contract lists these four methods; a
 *  method outside them is a request the client does not know and leaves
 *  alone, so a reader drops it before typing it as this. */
export type NextRequest =
    | { method: 'GET' | 'DELETE'; href: string; body?: never; body_schema?: never }
    | {
          method: 'POST' | 'PATCH';
          href: string;
          body: Record<string, unknown>;
          body_schema?: never;
      }
    | { method: 'POST' | 'PATCH'; href: string; body?: never; body_schema: string };

/** The Studio offer, present when the request set `route: true`. */
export type Route = {
    mode: 'auto' | 'offer';
    /** The router's; absent when it gives none and `mode` is the engine's. */
    probability?: number;
};

/** The stretch of a part's sentence a token sits in: `heading` states what
 *  the part reads, `byline` its latest year, unit, source and a bound
 *  method, `coverage` the count of parts answered, `departure` one way the
 *  answer departs from the question, `assumption` the clause naming what the
 *  answer assumed. */
export type TokenSegment = 'heading' | 'byline' | 'coverage' | 'departure' | 'assumption';

/** One stretch of a part's sentence; their texts concatenate to it. A text
 *  token holds the words between the names; any other token holds words
 *  that name something, which is also among the part's `names`. `kind` is
 *  an open string. */
export type Token = {
    kind: string;
    text: string;
    /** The graph node the words name. A provider, recipient or place token
     *  holds the entity or the group's published total; a measure token holds
     *  the measured property of the dataset's shape, which two measures can
     *  share, so the dataset id (not this node) identifies the measure; a slot
     *  token holds the bound value or the group a set was drawn from (`about`
     *  names the slot); a source, unit or method token holds the facet's value.
     *  Text and period tokens have none. */
    node?: NodeId;
    /** `asked` words the question's reading bound, `assumed` a value DFO
     *  chose, `provider_reported` a source whose table is the provider's own
     *  report of its flows. A text token has none. */
    origin?: 'asked' | 'assumed' | 'provider_reported';
    about?: string;
    segment: TokenSegment;
};

/** How a part came to name something: `asked` the question named it,
 *  `served` the source the part reads, `assumed` a value DFO chose,
 *  `excluded` a source the question's words excluded, `provider_reported` a
 *  served source whose table is the provider's own report of its flows. */
export type NameOrigin = 'asked' | 'served' | 'assumed' | 'excluded' | 'provider_reported';

/** One thing a part names, other than a publisher code. `kind` is an open
 *  string (measure, place, provider, recipient, period, slot, source, unit,
 *  method). Each member of a group, and each later member of a set the
 *  words name, has a name of its own. */
export type NodeName = {
    kind: string;
    /** absent for words that name no node and for a name DFO could not
     *  resolve */
    node?: NodeId;
    label: string;
    origin: NameOrigin;
    about?: string;
    /** On each member's name where the part reads a named group's members
     *  in its place: the group. */
    member_of?: NodeId;
    /** On the name of a total a dataset publishes for a group the part
     *  resolved: the group it is the total of. */
    total_of?: NodeId;
};

/** A publisher's series code for the part's data. `exact` is true when the
 *  part's data is the series the publisher files under this code and no
 *  other. */
export type CodeName = {
    kind: 'code';
    text: string;
    exact: boolean;
};

/** Everything a part names, in no order. */
export type Name = NodeName | CodeName;

/** An operation the question asked for. */
export type AnswerStep = {
    verb: string;
    phrase: string;
    over?: unknown;
    period?: unknown;
};

/** A measure shape: any of its members alone names a reading. */
export type DefinitionShapeMeasure = {
    measure?: NodeId;
    population_type?: NodeId;
    stat_type?: NodeId;
    measurement_qualifier?: NodeId;
    measurement_denominator?: { ref: NodeId } | { unresolved: true };
    slots?: Record<string, unknown>;
};

export type DefinitionShape = DefinitionShapeMeasure | { variable: NodeId };

/** The nodes bound to each role name. */
export type DefinitionRoles = Record<string, NodeId[]>;

/** A role a part can ask for member by member: creditor and debtor for debt,
 *  provider and recipient for everything else. Answers and definitions name
 *  provider and recipient alone. */
export type OpenRole = 'provider' | 'recipient' | 'creditor' | 'debtor';

export type DefinitionWindow = {
    kind: 'all' | 'latest' | 'range';
    from?: number | null;
    to?: number | null;
    include?: unknown[];
};

export type DefinitionUnit = {
    currency?: string | { role: 'provider' | 'recipient' | 'place' };
    prices?: 'current' | 'constant';
    base_year?: number;
};

export type PartyTotals = 'kept' | 'left_out';

/** The members of a definition an edit sets. */
export type DefinitionSet = {
    shape?: DefinitionShape;
    /** Constraint slots to bind, by property id, each to one code, which
     *  takes in its descendants; every other slot of the base's shape stays.
     *  Route 7 gives each constraint-slot item the edit that sets its code
     *  here. */
    slots?: Record<string, NodeId>;
    roles?: DefinitionRoles;
    open_roles?: string[];
    window?: DefinitionWindow;
    unit?: DefinitionUnit;
    facets?: Record<string, string | null>;
    party_totals?: PartyTotals;
};

/** A scope option id on a rule axis: `<axis>:<option>`, such as
 *  `flow_scope:inclusive`. */
export type ScopeOptionId = string;

/** The scope axes whose options are rules, each listed whole. */
export type RuleAxis = 'sector' | 'region' | 'measure_basis' | 'flow_scope' | 'donor' | 'recipient';

/** The base's whole on one axis; `option` names the whole the axis offers,
 *  and its absence the whole the axis declares. */
export type EditWhole = {
    axis: 'flow_scope' | 'donor' | 'recipient';
    option?: ScopeOptionId;
};

/** An edit of a dataset (route 5's body): `options`, `set`, `clear`, or
 *  `whole` alone. `options` switches scope options on before `set` and
 *  `clear` apply. `clear` names members as `roles.<role>`,
 *  `open_roles.<role>` or `facets.<facet>`. */
export type Edit = {
    base: DatasetOrOldId;
    whole?: EditWhole;
    options?: ScopeOptionId[];
    set?: DefinitionSet;
    clear?: string[];
};

export type Assumption = {
    code: string;
    about?: string;
    /** A LabelledNode[] for `expanded_to_children`. */
    value?: unknown;
    detail?: string;
    edit?: Edit;
};

/** A scope option by its id and, where the part's choice lists it, its
 *  label. */
export type ScopeOptionRef = {
    id: ScopeOptionId;
    label?: string;
};

export type Departure = {
    code: string;
    about?: string;
    /** A ScopeOptionRef on stated_choice_not_applied and
     *  carried_choice_not_applied: the option the part left out (`asked`)
     *  and the one its axis holds instead (`served`). */
    asked?: unknown;
    served?: unknown;
    detail?: string;
    edit?: Edit;
};

export type Coverage = {
    /** How the footprint was counted: `exact` counts the observations in the
     *  years served (`from` and `to` are the years the data holds), `breadth`
     *  counts the dimensions the data spans (`from` and `to` bound the years),
     *  `bare` could not count. */
    kind?: 'exact' | 'breadth' | 'bare';
    places?: number;
    from?: number | null;
    to?: number | null;
    /** Absent on a part when the count is not known. */
    series?: number;
    rows?: number;
    rows_exact?: boolean;
    held_back?: string[];
    /** The runs of years `held_back` states, one per run, in its order. */
    held_back_runs?: HeldBackRun[];
    gaps_known?: boolean;
    /** The calendar years the part's series hold data in, whatever window the
     *  part reads. `gap_years` is absent where the gaps are not known. */
    years_with_data?: { from: number; to: number; gap_years?: number[] };
    /** Members with data on each side the question left open, newest year
     *  first. */
    recent_years?: { year: number; providers?: number; recipients?: number }[];
};

/** A run of years the data holds back: `partial` for years the source has
 *  reported only in part, else projected years; `served` when the request
 *  opted in and the years are in the answer. */
export type HeldBackRun = {
    start_year: number;
    end_year: number;
    partial: boolean;
    served: boolean;
    source: NodeId;
    source_name?: string;
    /** How much of `start_year` is reported, against the year before it. */
    reported_share?: { basis: 'value' | 'series'; share: number; against: number };
};

export type Members = {
    count: number;
    items?: LabelledNode[];
    exact?: boolean;
    /** How many variables a build of the dataset serves; absent where the
     *  answer could not settle which the dataset holds. */
    served?: number;
    digest?: string;
};

/** The latest reading of the one series a definite part serves. Absent when
 *  the part serves more than one series, when that number is not known, and
 *  when the answer read no observations, read a cut list of the part's series,
 *  or found no point in the one it read, so a part whose `coverage.series` is
 *  1 can have none. */
export type PartPreview = {
    label?: string;
    period: string;
    value: number | null;
    unit?: string;
};

export type OpenAxisValue = {
    value: string;
    count: number;
};

export type OpenAxis = {
    axis: string;
    values: OpenAxisValue[];
    distinct: number;
    unstated: number;
    /** true when a build sums the variables over this axis into one series. */
    summable: boolean;
    /** true when the definition binds the axis to several codes, or to a code
     *  and those below it. The part's scope names them. */
    bound?: boolean;
};

/** A role a definite part names no entity on, with how many entities its
 *  dataset holds on it (`null` when the answer could not count them). */
export type EntityAxis = {
    role: string;
    members: number | null;
};

export type Candidate = {
    dataset: DatasetRef;
    sentence?: string;
    reason?: string;
    assumptions?: Assumption[];
    warnings?: Warning[];
};

export type AlternativeMeasure = {
    relation: 'measure';
    label: string;
    axis?: string;
    about?: string;
    dataset: DatasetRef;
    rows?: number;
    rows_exact?: boolean;
};

export type AlternativeRelated = {
    relation: 'related';
    label: string;
    reason?: string;
    about?: string;
    dataset: DatasetRef;
};

export type AlternativeNearest = {
    relation: 'nearest';
    label: string;
    sentence?: string;
    axis?: string;
    dataset: DatasetRef;
};

export type AlternativeAlternate = {
    relation: 'alternate';
    label: string;
    sentence?: string;
    reason?: string;
    dataset: DatasetRef;
};

/** What settled the active option of a rule axis: the question's words or
 *  a switch (`asked`), an entry carried from an earlier turn (`carried`),
 *  the axis's default rule (`assumed`), or the option a described dataset
 *  has (`held`). */
export type SettledBy = 'asked' | 'carried' | 'assumed' | 'held';

/** The unit a unit scope option names, in its `params`: constant prices
 *  carry their base year, current prices none. */
export type ScopeUnitParams = {
    currency: string;
    prices: 'current' | 'constant';
    base_year?: number;
    noun: string;
};

export type AlternativeScope = {
    relation: 'scope';
    axis: string;
    label: string;
    /** The option's id on a rule axis, the same on every part. */
    id?: ScopeOptionId;
    node?: NodeId;
    active: boolean;
    /** On the active option of a rule axis. */
    settled_by?: SettledBy;
    /** On the active option of a rule axis settled by an entry made for a
     *  concept, such as health. */
    concept?: string;
    available: boolean;
    reason?: string;
    /** The reason's parameters: words, and on a unit option its unit. */
    params?: { unit?: ScopeUnitParams } & Record<string, string | ScopeUnitParams>;
    /** The years a partial option covers, as closed `[first, last]` spans;
     *  absent when it covers every year the part asks for, or none. */
    years?: [number, number][];
    /** On a unit option, the years of the dataset with no exchange rate, as
     *  closed `[first, last]` spans. The edit then sets the window to `years`. */
    years_without_rate?: [number, number][];
    about?: string;
    caveats?: string[];
    edit?: Edit;
    /** On an available source that is not active, where reading from it
     *  changes the family, measure or shape: the dataset that reads from it.
     *  A source alternative carries one of `edit` and `dataset`. */
    dataset?: DatasetRef;
};

/** An offered change: `edit` (route 5), `ask` (route 4) or both. */
export type AlternativeEdit = {
    relation: 'edit';
    label: string;
    node?: NodeId;
} & ({ edit: Edit; ask?: AnswerRequest } | { edit?: Edit; ask: AnswerRequest });

export type Alternative =
    | AlternativeMeasure
    | AlternativeRelated
    | AlternativeNearest
    | AlternativeAlternate
    | AlternativeScope
    | AlternativeEdit;

/** The relation an alternative has to its part. */
export type AlternativeRelation = Alternative['relation'];

export type Refusal = {
    code: string;
    action: Action;
    detail?: string;
    pointer?: string;
    retry_after?: number;
    /** The values the refusal names: a no_data refusal's `elected_count`,
     *  the readings DFO elected. */
    params?: { elected_count?: number };
    alternatives?: Alternative[];
    next?: NextRequest[];
};

/** The members every part kind may hold. */
type PartBase = {
    index: number;
    question?: string;
    sentence?: string;
    tokens?: Token[];
    names?: Name[];
    steps?: AnswerStep[];
    assumptions?: Assumption[];
    departures?: Departure[];
    coverage?: Coverage;
    members?: Members;
    preview?: PartPreview;
    warnings?: Warning[];
    partial?: boolean;
    alternatives?: Alternative[];
    alternatives_truncated?: boolean;
};

export type PartDefinite = PartBase & {
    status: 'definite';
    dataset: DatasetRef;
    sentence: string;
    open_axes?: OpenAxis[];
    entity_axes?: EntityAxis[];
    licence?: Licence;
    /** The ids of the answer's guides that apply to the part's dataset,
     *  most specific first. */
    guides?: string[];
};

/** Several datasets read the part; `question` or `sentence` is present. */
export type PartCandidates = PartBase & {
    status: 'candidates';
    candidates: Candidate[];
    candidates_total: number;
};

export type PartNoData = PartBase & {
    status: 'no_data';
    /** The reading DFO elected, which holds no data at the scope asked;
     *  absent when none was elected. */
    dataset?: DatasetRef;
    refusal: Refusal;
    sentence: string;
    tokens: Token[];
    /** The ids of the answer's guides that apply to the part's dataset,
     *  most specific first. */
    guides?: string[];
};

export type PartUnsupported = PartBase & {
    status: 'unsupported';
    refusal: Refusal;
};

export type Part = PartDefinite | PartCandidates | PartNoData | PartUnsupported;

export type PartStatus = Part['status'];

/** The answer's status over its parts. The contract leaves it open and
 *  gives no reading for a status the client does not know; the parts'
 *  statuses are closed. */
export type AnswerStatus =
    'definite' | 'candidates' | 'no_data' | 'unsupported' | 'mixed' | 'declined' | OtherString;

/** Route 4's answer, buffered, or as the stream's `result` event. A
 *  declined answer has `refusal`. */
export type Answer = {
    release: ReleaseId;
    question: string;
    status: AnswerStatus;
    sentence?: string;
    parts: Part[];
    refusal?: Refusal;
    warnings?: Warning[];
    guides?: string[];
    next?: NextRequest[];
    /** The UTC day the answer was read against, `YYYY-MM-DD`. */
    as_of: string;
    route?: Route;
};

/** An entity a parts body names: by text, with a node or a name to look
 *  up (not both). */
export type AnswerEntityRequest = {
    text: string;
    role?: 'provider' | 'recipient' | 'place' | 'creditor' | 'debtor';
    members?: boolean;
    /** true for an entity the question leaves out, such as Egypt in "ODA to
     *  Africa excluding Egypt". A source's publisher leaves its source out;
     *  any other entity is not subtracted, and the answer warns
     *  `query_qualifier_dropped`. */
    exclude?: boolean;
} & ({ node?: NodeId; name?: never } | { node?: never; name?: string });

/** A source a parts body names, by text, node or both. */
export type AnswerSourceRequest = {
    exclude?: boolean;
} & ({ text: string; node?: NodeId } | { text?: string; node: NodeId });

export type AnswerPartRequest = {
    text: string;
    separate?: boolean;
    open_roles?: OpenRole[];
    entities?: AnswerEntityRequest[];
    time?: string;
    unit?: string;
    sources?: AnswerSourceRequest[];
    code?: string;
    steps?: AnswerStep[];
    /** Up to eight words that narrow the measure, such as `in fragile
     *  states`; the answer binds each or warns `query_qualifier_dropped`. */
    qualifiers?: string[];
    /** Up to eight dimensions the part is broken down by, written without
     *  `by`, such as `sex`. */
    breakdowns?: string[];
    /** Up to eight CRS purpose codes the part reads: three-digit sector or
     *  five-digit purpose codes. */
    purpose_codes?: string[];
    /** The form the measure is asked in. */
    quantity?: AnswerQuantity;
};

/** The form a part's measure is asked in: `base` (the quantity divided by,
 *  in words) goes only with `rate` or `share`, and `scale` (the count of
 *  people or events, at least 2) only with `per_head_base`. */
export type AnswerQuantity =
    | { form: 'per_person' | 'per_area'; base?: never; scale?: never }
    | { form: 'rate' | 'share'; base?: string; scale?: never }
    | { form: 'per_head_base'; base?: never; scale?: number };

/** A question; only this body takes `route`. */
export type AnswerQuestionRequest = {
    question: string;
    route?: boolean;
    skip_cache?: boolean;
};

/** A scope entry the conversation settled earlier, carried into a turn. */
export type CarriedEntry = {
    axis: RuleAxis;
    /** `<axis>:<option>` */
    option_id: string;
    provenance: 'carried';
    /** The concept the entry was made for; absent when the axis has none. */
    concept?: string;
    /** Where the entry was read or switched. */
    origin?:
        | { kind: 'text'; text: string; start: number; end: number }
        | { kind: 'choice'; choice_id: string };
};

/** The conversation a parts body is asked in. */
export type AnswerContext = {
    user_message?: string;
    carried_entries?: CarriedEntry[];
};

export type AnswerPartsRequest = {
    parts: AnswerPartRequest[];
    context?: AnswerContext;
    skip_cache?: boolean;
};

/** A dataset alone: its described part. */
export type AnswerBaseRequest = {
    base: DatasetOrOldId;
    skip_cache?: boolean;
};

/** `T` with each member of `Others` that `T` lacks typed as absent, so a
 *  union of such bodies accepts no mix of them. */
type Only<T, Others> = T & { [K in Exclude<keyof Others, keyof T>]?: never };

/** Route 4's request body: exactly one of a question, parts and a base. */
export type AnswerRequest =
    | Only<AnswerQuestionRequest, AnswerPartsRequest & AnswerBaseRequest>
    | Only<AnswerPartsRequest, AnswerQuestionRequest & AnswerBaseRequest>
    | Only<AnswerBaseRequest, AnswerQuestionRequest & AnswerPartsRequest>;

/** An RFC 9457 problem, as a non-2xx body or the stream's `error` event.
 *  `pointer` names the body member the problem is about, `parameter` the
 *  query parameter or header. */
export type Problem = {
    type: string;
    title?: string;
    status: number;
    detail?: string;
    code: string;
    action: Action;
    retry_after?: number;
    /** A sub-code that narrows `code`, such as `file_pending` under
     *  `service_unavailable`, `build_over_anonymous_cap` under
     *  `unauthenticated` or `spend_share_spent` under `allowance_exhausted`; any code can gain a cause. */
    cause?: string;
    pointer?: string;
    parameter?: string;
    /** The values the problem names, read as a refusal's `params` are.
     *  `unauthenticated` with cause `build_over_anonymous_cap` carries
     *  `rows_estimated` and `cap` where the rows are over the cap, and
     *  `requests_estimated` and `requests_cap` where the source requests are. */
    params?: ProblemParams;
    alternatives?: Alternative[];
    next?: NextRequest[];
    current?: string;
    trace_id?: string;
};

/** Why one item of a page is refused in a write, or left an id in a read of
 *  the page with its items. `pointer` is the item, as `/items/3`, or its member at
 *  fault, as `/items/3/title`. */
export type ItemProblem = {
    pointer: string;
    code: string;
    action: Action;
    cause?: string;
    detail?: string;
    params?: ProblemParams;
    next?: NextRequest[];
};

export type ProblemParams = {
    /** On a refused write of a page: the problem of each item at fault, in page
     *  order. */
    items?: ItemProblem[];
    /** On `allowance_exhausted`: the allowance that is spent, by its name in the
     *  limits of GET /v2, such as `component_writes`, or `model_spend`. */
    allowance?: string;
    rows_estimated?: number;
    cap?: number;
    requests_estimated?: number;
    requests_cap?: number;
} & Record<string, unknown>;

/** The stream's `accepted` event. */
export type SseAccepted = {
    release?: ReleaseId;
    trace_id?: string;
};

/** The stream's `interpretation` event: every part's question, and the
 *  Studio offer when the request set `route: true`. */
export type SseInterpretation = {
    parts: { index: number; question: string }[];
    route?: Route;
};

/** Route 4's stream: each event's name and its data. */
export type AnswerEvent =
    | { event: 'accepted'; data: SseAccepted }
    | { event: 'interpretation'; data: SseInterpretation }
    | { event: 'part'; data: Part }
    | { event: 'result'; data: Answer }
    | { event: 'error'; data: Problem };

export type AnswerEventName = AnswerEvent['event'];

/** The years an entity or facet option covers. */
export type OptionCoverage = { from: number; to: number };

/** A change an option offers, ready to post to route 5. */
export type OptionEdit = {
    /** the words of the choice, such as Add Kenya or Constant 2022 euros */
    label: string;
    /** `set` gives the dataset this option alone; `add` and `remove` change
     *  the members of an entity role by this entity */
    change: 'set' | 'add' | 'remove';
    /** the price basis the edit states, on a currency or base_year option */
    prices?: 'current' | 'constant';
    edit: Edit;
};

/** A provider, recipient or place option. */
export type OptionEntity = {
    kind: 'entity';
    id: string;
    label: string;
    /** On a provider or recipient option that is no single party: a published
     *  `total`, or a `residual` given to no party. */
    party_kind?: string;
    coverage?: OptionCoverage;
    rows?: number;
    rows_exact?: boolean;
    /** An entity the role does not bind offers `add` and one it binds
     *  `remove`, each beside `set`. An edit route 5 refuses is left out. */
    edits: OptionEdit[];
};

/** A source, unit or method option. */
export type OptionFacet = {
    kind: 'facet';
    id: string;
    label: string;
    coverage?: OptionCoverage;
    rows?: number;
    rows_exact?: boolean;
    edits: OptionEdit[];
};

/** A constraint slot's code. */
export type OptionSlot = {
    kind: 'slot';
    id: string;
    label: string;
    rows?: number;
    rows_exact?: boolean;
    parent?: NodeId;
    edits: OptionEdit[];
};

/** A currency the unit conversion converts to: `id` is the ISO 4217 code and
 *  `label` the plural noun. */
export type OptionCurrency = {
    kind: 'currency';
    id: string;
    label: string;
    /** the roles whose one bound entity has this currency as its national
     *  currency */
    roles?: CurrencyRole[];
    /** its conversion at current prices, absent when no year converts */
    current?: ConversionPrices;
    /** its conversion at constant prices, absent when no year or no base
     *  year converts */
    constant?: ConversionPrices;
    /** at most one edit at each price basis, none for the unit in force */
    edits: OptionEdit[];
};

/** A base year the unit conversion converts at. Its edit states constant
 *  prices in the unit's currency at that base year. */
export type OptionBaseYear = {
    kind: 'base_year';
    id: string;
    label: string;
    edits: OptionEdit[];
    /** whether it is the base year of the unit in force, which carries no
     *  edit */
    active: boolean;
};

/** One option of route 7, by `kind`. The contract lists these five kinds; an
 *  option of a kind the client does not know is shown by `id` and `label`
 *  alone, so a reader keeps only those two members of it. */
export type OptionItem = OptionEntity | OptionFacet | OptionSlot | OptionCurrency | OptionBaseYear;

export type OptionKind = OptionItem['kind'];

/** An option of a kind the contract does not list, as a reader keeps it:
 *  its `id` and `label` alone. */
export type OptionOther = { kind: OtherString; id: string; label: string };

/** The entity roles a currency item names. The contract types them as
 *  strings. */
export type CurrencyRole = 'provider' | 'recipient' | 'place' | OtherString;

/** One price basis a currency converts a dataset at (route 7 axis=currency,
 *  whose item id is the ISO 4217 code and label the plural noun). */
export type ConversionPrices = {
    /** the first and last years a request at this basis shows */
    coverage: { from: number; to: number };
    /** the years of the dataset with no exchange rate this basis reads. The
     *  option's edit at this basis then also sets the window to `coverage`. */
    years_without_rate?: YearSpan[];
    /** constant prices only: the base years a request takes, ascending, at
     *  least one span; a year between two spans has no exchange rate */
    base_years?: YearSpan[];
    /** constant prices only: the base year a request naming none completes to */
    base_year?: number;
    /** whether this currency at this basis is the unit in force; at most one
     *  basis of one currency item is. At constant prices axis=base_year marks
     *  the stated base year, which can differ from base_year. */
    active: boolean;
};

/** A page of route 7's options; `next_page_token` names the next page. */
export type OptionPage = {
    items: (OptionItem | OptionOther)[];
    /** True when a read behind the listing was cut, on every page of that
     *  listing, or when the edit check of an item on this page went
     *  unanswered. The page answers `no-store`, a reread can list other
     *  items, and an item with empty `edits` has none to offer. */
    partial: boolean;
    next_page_token?: string;
    /** On a page of an entity role: the edit that leaves the role unstated,
     *  ready to post to route 5. Absent where route 5 refuses it. */
    clear?: Edit;
    /** Why the page leaves figures out: `observations_withdrawn` or
     *  `withdrawal_check_failed`. */
    warnings?: Warning[];
};

/** How long a version is kept: `temporary` until `expires_at`, `kept` while
 *  a component or a hold draws on it, `permanent` (a citation makes it)
 *  for good, with its dataset's definition. A value the client does not
 *  know reads as temporary with no known expiry. */
export type Retention = 'temporary' | 'kept' | 'permanent' | OtherString;

/** A retention and the expiry it carries: `expires_at` is present exactly
 *  when the retention is temporary. The type cannot refuse `temporary` with
 *  no expiry, which the open arm takes as an unknown value. */
export type Retained =
    | { retention: 'temporary'; expires_at: string }
    | { retention: Exclude<Retention, 'temporary'>; expires_at?: never };

/** A dataset's latest version, or one item of route 9's versions list.
 *  `data_built_at` is when the data were built, which says how old they are:
 *  on a derived version the oldest of the versions under it, while `built_at`
 *  is when the calculation ran. Absent where that is not known. */
export type VersionRef = {
    id: VersionId;
    built_at: string;
    data_built_at?: string;
    release?: ReleaseId;
    stale?: boolean;
    href: string;
} & Retained;

/** Route 9's page of versions. */
export type VersionPage = {
    items: VersionRef[];
    next_page_token?: string;
};

/** Whether a file is written. A state the client does not know reads as
 *  `pending`; a pending file's rows URL answers 503 `service_unavailable`
 *  with cause `file_pending`. */
export type FileState = 'stored' | 'pending' | OtherString;

/** A file with its size and digest, both present once `state` is `stored`.
 *  `ready_in` is seconds. */
export type FileDigest = {
    href: string;
    bytes?: number;
    sha256?: string;
    state: FileState;
    ready_in?: number;
};

/** A file built on request. `ready_in` is seconds. */
export type FileLink = {
    href: string;
    state: FileState;
    ready_in?: number;
};

/** A version's files. `frame` is the canonical frame the version id is
 *  computed from; the others hold the same rows with names. */
export type Files = {
    csv?: FileDigest;
    parquet?: FileDigest;
    xlsx?: FileLink;
    bundle?: FileLink;
    frame?: FileDigest;
};

/** A version's facts (routes 8 and 10), with the members the site reads:
 *  `cite_as` is the link a citation of the version prints. A rebuild that
 *  returns another `cv_` adds `requested`, `rows_changed` and `changed`. */
export type VersionFacts = {
    id: VersionId;
    dataset: DatasetRef;
    built_at: string;
    /** When the data were built (VersionRef). */
    data_built_at?: string;
    release?: ReleaseId;
    rows_sha256: string;
    files: Files;
    cite_as: string;
    /** The unit of `part_value` and `whole_value`, present on a version whose
     *  rows are a share's; null where the data declares none. */
    amounts_unit?: DescriptionUnit | null;
    requested?: VersionId;
    rows_changed?: boolean;
    changed?: string[];
} & Retained;

/** What a search part reads of its version's facts: the exact count, and the
 *  citation. */
export type VersionSummary = {
    coverage?: Coverage;
    dimensions?: { name: string; count?: number }[];
    cite_text?: string;
    citation?: {
        ref?: string;
        source?: string;
        publisher?: string;
        licence?: string;
        licence_url?: string;
    }[];
};

/** What a succeeded job made: the version and its files. `requested` is the
 *  version asked for when it differs. */
export type JobResult = {
    kind: 'version';
    version: VersionId;
    href: string;
    files: Files;
    requested?: VersionId;
    rows_changed?: boolean;
    changed?: string[];
};

/** A build's progress; `rows_estimated` is null until estimated. */
export type JobProgress = {
    rows_written: number;
    rows_estimated: number | null;
};

/** The members every job status shares. `kind` is an open string. */
type JobBase = {
    id: JobId;
    kind: string;
    dataset: DatasetRef;
    progress: JobProgress;
    created_at: string;
};

export type JobQueued = JobBase & { status: 'queued'; done: false };

export type JobRunning = JobBase & { status: 'running'; done: false };

export type JobSucceeded = JobBase & { status: 'succeeded'; done: true; result: JobResult };

export type JobFailed = JobBase & { status: 'failed'; done: true; problem: Problem };

/** A job in a status outside the four above, cancelled among them. `done`
 *  says whether it is final, and a final one has `result` or `problem`. */
export type JobOther = JobBase & {
    status: OtherString;
    done: boolean;
    result?: JobResult;
    problem?: Problem;
};

/** A job (route 12), by `status`. */
export type Job = JobQueued | JobRunning | JobSucceeded | JobFailed | JobOther;

/** One row of a version as route 11's `format=json` pages and a component's
 *  `payload.rows` serve it, with the CSV's columns. `stat_var` is the
 *  variable's id without the `dcid:` prefix, and `stat_var_label` its name,
 *  null where the graph has none and absent from an older API (isFrameRow).
 *  Each role of the dataset, such
 *  as `financingRecipient`, is a column holding the entity's node id, beside
 *  `<role>_label`, `<role>_code`, `<role>_code_system` and the party columns
 *  `<role>_party_kind`, `<role>_type`, `<role>_party_class` and
 *  `<role>_party_whole`. A column the client does not know is a further
 *  dimension of the row. */
export type FrameRow = {
    stat_var: string;
    stat_var_label?: string | null;
    time_period: string;
    value: number | null;
    /** The amount a share divides and the one it divides by, in the version's
     *  `amounts_unit`; facts of the value, and no dimension of the row. */
    part_value?: number | null;
    whole_value?: number | null;
    unit?: string | null;
    unit_label?: string | null;
    currency?: string | null;
    /** `current` or `constant`. */
    price_basis?: string | null;
    base_year?: number | null;
    measurementMethod?: string | null;
    measurementMethod_label?: string | null;
    provenance?: string | null;
    provenance_label?: string | null;
    status?: string | null;
    [column: string]: string | number | null | undefined;
};

/** A page of route 11's rows. */
export type RowPage = {
    items: FrameRow[];
    next_page_token?: string;
};

/** What a graph node is. A kind the client does not know reads as
 *  `other`. */
export type NodeKind =
    | 'place'
    | 'group'
    | 'organisation'
    | 'indicator'
    | 'source'
    | 'code'
    | 'class'
    | 'property'
    | 'other'
    | OtherString;

/** The kinds a component is created as. */
export type ComponentKindKnown =
    'line' | 'bar' | 'key_number' | 'table' | 'note' | 'source' | 'page' | 'citation';

/** A component's kind as a response carries it. A kind the client does not
 *  know is a component shown by its `links.image`, or by id alone. */
export type ComponentKind = ComponentKindKnown | OtherString;

/** A component's source: the dataset and the version it draws on. */
export type ComponentSource = {
    dataset: DatasetRef;
    version?: VersionId;
};

/** A component's source as a create names it, by dataset id. A citation
 *  names both members. */
export type ComponentSourceRequest = {
    dataset: DatasetOrOldId;
    version?: VersionId;
};

/** The version a current drawing draws on. `fallback` names the version the
 *  component wanted where it draws on another. */
export type ComponentDrawnOn = {
    version: VersionId;
    retention?: Retention;
    expires_at?: string;
    since?: string;
    /** Whether a live component may not draw the latest data. */
    stale?: boolean;
    /** Beside `stale` only, where the dataset's next version was refused: why. */
    stale_reason?:
        | 'series_counted_twice'
        | 'stock_added_over_years'
        | 'share_part_outside'
        | 'unlike_units'
        | 'ratio_added_over_years';
    fallback?: {
        wanted: VersionId;
        /** `labels_unreadable`: the labels of the wanted version's rows could
         *  not be read. */
        reason: 'value_unmatched' | 'limit_exceeded' | 'version_incompatible' | 'labels_unreadable';
    } | null;
};

/** The links a component carries: `version_data` the rows of the version it
 *  draws on, `version` that version's facts (on a citation), `rows` its own
 *  rows, `image` its picture. */
export type ComponentLinks = {
    version_data?: string;
    version?: string;
    rows?: string;
    image?: string;
};

/** What a read of a component and the answer to a write both state. `live` is
 *  present exactly on a page. */
type ComponentBase = {
    id: ComponentId;
    kind: ComponentKind;
    /** On a page: the code of its public address, `/s/{share_code}`. */
    share_code?: string;
    revision: number;
    /** How a line or bar is shown, its kind where absent or unknown. */
    view?: ComponentView | OtherString;
    title?: string;
    text?: string;
    source?: ComponentSource;
    select?: Record<string, unknown>;
    /** On a page: one card per item, in item order. */
    layout?: LayoutCard[];
    live?: boolean;
    revisions: { revision: number; created_at: string; version?: VersionId }[];
    published: boolean;
    listed: boolean;
    created_at: string;
};

/** A component as a write stored it, which every write answers. */
export type ComponentStored = ComponentBase & {
    items?: ComponentId[];
    drawn_on?: ComponentDrawnOn;
    /** Only in the answer to a DELETE. */
    withdrawn?: true;
};

/** A component as a read gives it. `drawn_on` and `payload` come only with a
 *  current drawing. */
export type Component = ComponentBase & {
    items?: (ComponentId | Component)[];
    /** On a page read with its items: why each item that is an id is not shown. */
    problems?: ItemProblem[];
    drawn_on?: ComponentDrawnOn;
    history?: { version: VersionId; since: string; revision: number; withdrawn?: true }[];
    warnings?: Warning[];
    /** `ordinal` says that the values are ranks, 1 being first. */
    payload?: {
        rows: FrameRow[];
        ordinal?: true;
        /** The change a key number shows, and the two periods compared. */
        change?: { value: number; derivation: string; basis: [string, string] };
    };
    /** What the component shows and how its figures were made, read by
     *  `readDescription` (src/lib/studio/description.ts). */
    description?: Record<string, unknown>;
    cite_as?: string;
    /** On a source card or a citation, the sources of its version. */
    citation?: VersionSummary['citation'];
    links?: ComponentLinks;
};

/** An item of a page to create that shows component `from`, at its current
 *  `revision`. A title, text or view that differs from the component's, or a
 *  note, makes a copy. `note` stands after the component's own text, and an item
 *  has it or a text. A `saved` item stays as it is when the page is made. */
export type ComponentShownRequest = {
    from: ComponentId;
    revision: number;
    saved?: true;
    /** The item follows its dataset. Not with `saved`. */
    live?: true;
    title?: string;
    text?: string;
    note?: string;
    view?: ComponentView;
};

/** An item of a page to create that is a new component. */
export type ComponentItemRequest = {
    kind: Exclude<ComponentKindKnown, 'page' | 'citation'>;
    saved?: true;
    title?: string;
    text?: string;
    source?: ComponentSourceRequest;
    select?: Record<string, unknown>;
    view?: ComponentView;
    published?: boolean;
};

/** The members a component create's body shares across kinds. */
type ComponentCreateBase = {
    title?: string;
    text?: string;
    select?: Record<string, unknown>;
    items?: (ComponentId | ComponentShownRequest | ComponentItemRequest)[];
    view?: ComponentView;
    layout?: LayoutCard[];
    listed?: boolean;
};

/** A component create's body (route 15). A citation names its source's
 *  dataset and version and takes no `published`; a page names its items;
 *  every other kind but a note names its source. */
export type ComponentCreateRequest =
    | (ComponentCreateBase & {
          kind: 'citation';
          source: Required<ComponentSourceRequest>;
          published?: never;
      })
    | (ComponentCreateBase & {
          kind: Exclude<ComponentKindKnown, 'citation'>;
          source?: ComponentSourceRequest;
          published?: boolean;
      });
