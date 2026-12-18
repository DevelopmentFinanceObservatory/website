/**
 * The v2 answer on the wire: route 4's request and answer
 * (`POST /v2/search/resolve`), its five stream events, and route 7's option
 * page (`GET /v2/datasets/{id}/options`). Mirrored by hand from dfo-apis's
 * v2 contract (`src/dfo_apis/v2/openapi.json`), with the contract's schema
 * names and member names. test/fixtures.test.ts checks every member set and
 * value set here against the contract, and test/fixtureTypes.ts checks the
 * generated v2 fixtures against these types.
 *
 * A response omits a member that has no value, so every optional member is
 * absent, never null, unless the contract allows null.
 *
 * No runtime code, so `node --test` imports it directly.
 */

/** A graph node id (dcid). */
export type NodeId = string;

/** A release id: 64 lowercase hex digits. */
export type ReleaseId = string;

/** A dataset id: `spec_` and 32 lowercase hex digits. */
export type SpecId = string;

/** A dataset id where an old id is accepted: a SpecId, or `ops_` and 32
 *  lowercase hex digits. */
export type DatasetOrOldId = string;

/** What a caller does about a refusal or a problem. */
export type Action = 'retry' | 'fix' | 'stop';

export type DatasetRef = {
    id: SpecId;
    href?: string;
};

export type LabelledNode = {
    id: NodeId;
    label: string;
};

export type Licence = {
    label: string;
    url: string;
};

export type Warning = {
    code: string;
    severity: 'info' | 'warn' | 'degraded';
    detail?: string;
    /** `{ members: LabelledNode[] }` for members_left_out,
     *  group_total_differs, unit_per_series, sums_components and
     *  splices_components. */
    params?: Record<string, unknown>;
    /** The dataset the warning is about, where it is about one. */
    dataset?: DatasetRef;
};

/** A follow-up request, ready to send as given. */
export type NextRequest = {
    tool?: 'search' | 'refine' | 'get_data' | 'run_steps' | 'chart' | 'describe' | 'get_skill';
    method: 'GET' | 'POST' | 'PATCH' | 'DELETE';
    href: string;
    body?: Record<string, unknown>;
};

/** The Studio offer, present when the request set `route: true`. */
export type Route = {
    mode: 'auto' | 'offer';
    probability: number;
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
export type NameRole = 'asked' | 'served' | 'assumed' | 'excluded' | 'provider_reported';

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
    role: NameRole;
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
    verb?: string;
    phrase?: string;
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

/** The two roles a part can ask for member by member. */
export type OpenRole = 'provider' | 'recipient';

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
 *  `provider:inclusive`. */
export type ScopeOptionId = string;

/** The scope axes whose options are rules, each listed whole. */
export type RuleAxis = 'sector' | 'region' | 'measure_basis' | 'provider' | 'donor' | 'recipient';

/** The base's whole on one axis; `option` names the whole the axis offers,
 *  and its absence the whole the axis declares. */
export type EditWhole = {
    axis: 'provider' | 'donor' | 'recipient';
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
    series?: number;
    rows?: number;
    rows_exact?: boolean;
    held_back?: string[];
    /** The runs of years `held_back` states, one per run, in its order. */
    held_back_runs?: HeldBackRun[];
    gaps_known?: boolean;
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
};

export type Members = {
    count?: number;
    items?: LabelledNode[];
    exact?: boolean;
    /** How many variables a build of the dataset serves; absent where the
     *  answer could not settle which the dataset holds. */
    served?: number;
    digest?: string;
};

/** A part's first value, shown before any data is read. */
export type PartPreview = {
    label?: string;
    period?: string;
    value?: number | null;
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
    summable?: boolean;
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
    active?: boolean;
    /** On the active option of a rule axis. */
    settled_by?: SettledBy;
    /** On the active option of a rule axis settled by an entry made for a
     *  concept, such as health. */
    concept?: string;
    available?: boolean;
    reason?: string;
    /** The reason's parameters: words, and on a unit option its unit. */
    params?: { unit?: ScopeUnitParams } & Record<string, string | ScopeUnitParams>;
    /** The years a partial option covers, as closed `[first, last]` spans;
     *  absent when it covers every year the part asks for, or none. */
    years?: [number, number][];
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
    candidates_total?: number;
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

export type AnswerStatus =
    'definite' | 'candidates' | 'no_data' | 'unsupported' | 'mixed' | 'declined';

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
    as_of?: string;
    route?: Route;
};

/** An entity a parts body names: by text, with a node or a name to look
 *  up (not both). */
export type AnswerEntityRequest = {
    text: string;
    role?: 'provider' | 'recipient' | 'place' | 'creditor' | 'debtor';
    members?: boolean;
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
};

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

/** An RFC 9457 problem, as a non-2xx body or the stream's `error` event. */
export type Problem = {
    type?: string;
    title?: string;
    status?: number;
    detail?: string;
    code: string;
    action: Action;
    retry_after?: number;
    cause?: string;
    pointer?: string;
    /** The values the problem names, read as a refusal's `params` are. */
    params?: Record<string, unknown>;
    alternatives?: Alternative[];
    next?: NextRequest[];
    current?: string;
    trace_id?: string;
};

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

/** One option of a dataset's role (route 7). */
export type OptionItem = {
    id: string;
    label: string;
    coverage?: { from?: number; to?: number };
    rows?: number;
    rows_exact?: boolean;
    parent?: NodeId;
    /** the edit that picks this option, ready to post to route 5; absent when
     *  the option has no edit form. A base_year item's edit states constant
     *  prices in its currency at that base year. */
    edit?: Edit;
    /** On an entity item (provider, recipient or place) the role does not bind:
     *  the edit that binds the role to its members and this entity, ready to
     *  post to route 5. Absent where route 5 refuses it. */
    add?: Edit;
    /** On an entity item the role binds: the edit that binds the role to its
     *  members less this entity, ready to post to route 5. Absent where route
     *  5 refuses it, as for a role left with no member. */
    remove?: Edit;
    /** On a base_year item: whether it is the base year of the unit in force,
     *  which carries no edit. Absent on the items of every other role. */
    active?: boolean;
    /** On a currency item: the roles whose one bound entity has this currency
     *  as its national currency. */
    roles?: CurrencyRole[];
    /** On a currency item: its conversion at current prices, absent when no
     *  year converts. */
    current?: ConversionPrices;
    /** On a currency item: its conversion at constant prices, absent when no
     *  year or no base year converts. */
    constant?: ConversionPrices;
};

/** The entity roles a currency item names. */
export type CurrencyRole = 'provider' | 'recipient' | 'place';

/** One price basis a currency converts a dataset at (route 7 role=currency,
 *  whose item id is the ISO 4217 code and label the plural noun). */
export type ConversionPrices = {
    /** the first and last years a request at this basis shows */
    coverage: { from: number; to: number };
    /** constant prices only: the first and last base years a request takes */
    base_years?: { from: number; to: number };
    /** constant prices only: the base year a request naming none completes to */
    base_year?: number;
    /** the edit stating this currency at this basis (constant: at base_year)
     *  as the dataset's unit; absent when route 5 refuses it, the unit in
     *  force included */
    edit?: Edit;
    /** whether this currency at this basis is the unit in force; at most one
     *  basis of one currency item is. At constant prices role=base_year marks
     *  the stated base year, which can differ from base_year. */
    active: boolean;
};

/** A page of route 7's options; `next_page_token` names the next page. */
export type OptionPage = {
    items: OptionItem[];
    /** True when a read behind the listing was cut, on every page of that
     *  listing, or when the edit check of an item on this page went
     *  unanswered. The page answers `no-store`, a reread can list other
     *  items, and an item without an `edit` has none to offer. */
    partial: boolean;
    next_page_token?: string;
    /** On a page of an entity role: the edit that leaves the role unstated,
     *  ready to post to route 5. Absent where route 5 refuses it. */
    clear?: Edit;
};
