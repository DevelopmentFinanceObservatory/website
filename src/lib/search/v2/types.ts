/**
 * The v2 wire the site reads, mirrored by hand from dfo-apis's v2 contract
 * (`src/dfo_apis/v2/openapi.json`) with its schema and member names. test/fixtures.test.ts checks
 * the member and value sets against the contract, and test/fixtureTypes.ts checks the generated v2
 * fixtures against these types.
 * A response omits a member that has no value, so an optional member is absent, never null, unless
 * the contract allows null. An enumeration the contract leaves open is typed as its known values or
 * any other string, `(string & {})`.
 * Comments in this folder name a route by its number: 4 is `POST /v2/search/resolve`, 5 `POST
 * /v2/datasets`, 7 `GET /v2/datasets/{id}/options`, 8 `POST /v2/datasets/{id}/versions`, 10 `GET
 * /v2/datasets/{id}/versions/{cv}`, 11 that path with `/data`, and 12 `GET /v2/jobs/{id}`.
 * No runtime code, so `node --test` imports this module directly.
 */

import type { ComponentView } from '../../components/client.ts';
import type { LayoutCard } from '../../components/pageLayout.ts';
import type { DescriptionUnit } from '../../studio/description.ts';
import type { YearSpan } from '../../yearSpans.ts';

/** A graph node id (dcid). */
export type NodeId = string;

export type ReleaseId = string;

/** `spec_` and 32 lowercase hex digits. */
export type SpecId = string;

/** A `SpecId`, or an old `ops_` id with 32 lowercase hex digits. */
export type DatasetOrOldId = string;

export type VersionId = string;

export type JobId = string;

export type ComponentId = string;

/** Kept apart from a known set's literals so editors offer them. */
type OtherString = string & {};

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

/** An unknown severity reads as `warn`. */
export type WarningSeverity = 'info' | 'warn' | 'degraded' | OtherString;

export type Warning = {
    code: string;
    severity: WarningSeverity;
    detail?: string;
    params?: Record<string, unknown>;
    dataset?: DatasetRef;
    /** The names of a derived version's inputs the warning comes from. Absent for a warning of the
     *  version's own build. */
    inputs?: string[];
};

/** A POST or PATCH has exactly one of `body`, sent as it is, and `body_schema`, which names the
 *  request schema the caller writes the body to. A reader drops a method outside these four before
 *  typing it as this. */
export type NextRequest =
    | { method: 'GET' | 'DELETE'; href: string; body?: never; body_schema?: never }
    | {
          method: 'POST' | 'PATCH';
          href: string;
          body: Record<string, unknown>;
          body_schema?: never;
      }
    | { method: 'POST' | 'PATCH'; href: string; body?: never; body_schema: string };

export type Route = {
    mode: 'auto' | 'offer';
    probability?: number;
};

/** `byline` is the part's latest year, unit, source and a bound method, `coverage` the count of
 *  parts answered, `departure` one way the answer departs from the question, and `assumption` what
 *  the answer assumed. */
export type TokenSegment = 'heading' | 'byline' | 'coverage' | 'departure' | 'assumption';

/** The texts concatenate to the sentence, and what a token names is also among the part's `names`. */
export type Token = {
    kind: string;
    text: string;
    /** The graph node the words name, absent on text and period tokens. Two measures can share a
     *  measure token's node, so the dataset id identifies the measure. A slot token's node is the
     *  bound value or the group a set was drawn from. */
    node?: NodeId;
    /** `provider_reported` is a source whose table is the provider's own report of its flows. */
    origin?: 'asked' | 'assumed' | 'provider_reported';
    about?: string;
    segment: TokenSegment;
};

export type NameOrigin = 'asked' | 'served' | 'assumed' | 'excluded' | 'provider_reported';

/** One thing a part names, other than a publisher code. Each member of a group, and each later
 *  member of a set the words name, has a name of its own. */
export type NodeName = {
    kind: string;
    node?: NodeId;
    label: string;
    origin: NameOrigin;
    about?: string;
    member_of?: NodeId;
    total_of?: NodeId;
};

export type CodeName = {
    kind: 'code';
    text: string;
    exact: boolean;
};

export type Name = NodeName | CodeName;

export type AnswerStep = {
    verb: string;
    phrase: string;
    over?: unknown;
    period?: unknown;
};

export type DefinitionShapeMeasure = {
    measure?: NodeId;
    population_type?: NodeId;
    stat_type?: NodeId;
    measurement_qualifier?: NodeId;
    measurement_denominator?: { ref: NodeId } | { unresolved: true };
    slots?: Record<string, unknown>;
};

export type DefinitionShape = DefinitionShapeMeasure | { variable: NodeId };

export type DefinitionRoles = Record<string, NodeId[]>;

/** Creditor and debtor are for debt, provider and recipient for everything else. Answers and
 *  definitions name provider and recipient alone. */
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

export type DefinitionSet = {
    shape?: DefinitionShape;
    /** Constraint slots to bind, by property id, each to one code, which takes in its descendants.
     *  Every other slot of the base's shape stays. */
    slots?: Record<string, NodeId>;
    roles?: DefinitionRoles;
    open_roles?: string[];
    window?: DefinitionWindow;
    unit?: DefinitionUnit;
    facets?: Record<string, string | null>;
    party_totals?: PartyTotals;
};

export type ScopeOptionId = string;

export type RuleAxis = 'sector' | 'region' | 'measure_basis' | 'flow_scope' | 'donor' | 'recipient';

/** The base's whole on one axis. Without `option` it is the whole the axis declares. */
export type EditWhole = {
    axis: 'flow_scope' | 'donor' | 'recipient';
    option?: ScopeOptionId;
};

/** Route 5's body: `options`, `set`, `clear`, or `whole` alone. `options` switches scope options on
 *  before `set` and `clear` apply. `clear` names members as `roles.<role>`, `open_roles.<role>` or
 *  `facets.<facet>`. */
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
    value?: unknown;
    detail?: string;
    edit?: Edit;
};

export type ScopeOptionRef = {
    id: ScopeOptionId;
    label?: string;
};

export type Departure = {
    code: string;
    about?: string;
    /** A `ScopeOptionRef` on `stated_choice_not_applied` and `carried_choice_not_applied`: the
     *  option the part left out (`asked`) and the one in its place (`served`). */
    asked?: unknown;
    served?: unknown;
    detail?: string;
    edit?: Edit;
};

export type Coverage = {
    /** `exact` counts the observations in the years served, `breadth` counts the dimensions the
     *  data spans (`from` and `to` bound the years), and `bare` could not count. */
    kind?: 'exact' | 'breadth' | 'bare';
    places?: number;
    from?: number | null;
    to?: number | null;
    series?: number;
    rows?: number;
    rows_exact?: boolean;
    held_back?: string[];
    held_back_runs?: HeldBackRun[];
    gaps_known?: boolean;
    /** Whatever window the part reads. `gap_years` is absent where the gaps are not known. */
    years_with_data?: { from: number; to: number; gap_years?: number[] };
    recent_years?: { year: number; providers?: number; recipients?: number }[];
};

/** `partial` is for years the source has reported only in part, else the years are projected.
 *  `served` says the request opted in and the years are in the answer. */
export type HeldBackRun = {
    start_year: number;
    end_year: number;
    partial: boolean;
    served: boolean;
    source: NodeId;
    source_name?: string;
    /** Of the value, or of the series with a figure, against the year before. */
    reported_share?: { basis: 'value' | 'series'; share: number; against: number };
};

export type Members = {
    count: number;
    items?: LabelledNode[];
    exact?: boolean;
    served?: number;
    digest?: string;
};

/** The latest reading of a part's one series. A part whose `coverage.series` is 1 can have none,
 *  when the answer read no observations, read a cut list of series, or found no point. */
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
    summable: boolean;
    /** True when the definition binds the axis to several codes, or to a code and those below it. */
    bound?: boolean;
};

/** `null` when the answer could not count the entities. */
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

/** `asked` is the question's words or a switch, `carried` an entry from an earlier turn, `assumed`
 *  the axis's default rule, and `held` the option a described dataset has. */
export type SettledBy = 'asked' | 'carried' | 'assumed' | 'held';

/** Constant prices have a base year, and current prices none. */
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
    id?: ScopeOptionId;
    node?: NodeId;
    active: boolean;
    settled_by?: SettledBy;
    concept?: string;
    available: boolean;
    reason?: string;
    params?: { unit?: ScopeUnitParams } & Record<string, string | ScopeUnitParams>;
    /** Closed `[first, last]` spans. Absent when the option covers every year the part asks for, or
     *  none. */
    years?: [number, number][];
    /** Closed `[first, last]` spans with no exchange rate. The edit then sets the window to
     *  `years`. */
    years_without_rate?: [number, number][];
    about?: string;
    caveats?: string[];
    edit?: Edit;
    /** On an available source whose reading changes the family, measure or shape: the dataset that
     *  reads from it. A source alternative has one of `edit` and `dataset`. */
    dataset?: DatasetRef;
};

/** `edit` is for route 5 and `ask` for route 4. */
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

export type AlternativeRelation = Alternative['relation'];

export type Refusal = {
    code: string;
    action: Action;
    detail?: string;
    pointer?: string;
    retry_after?: number;
    params?: { elected_count?: number };
    alternatives?: Alternative[];
    next?: NextRequest[];
};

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
    /** The ids of the answer's guides that apply, most specific first. */
    guides?: string[];
};

export type PartCandidates = PartBase & {
    status: 'candidates';
    candidates: Candidate[];
    candidates_total: number;
};

export type PartNoData = PartBase & {
    status: 'no_data';
    /** The reading DFO elected, which has no data at the scope asked. Absent when none was elected. */
    dataset?: DatasetRef;
    refusal: Refusal;
    sentence: string;
    tokens: Token[];
    /** The ids of the answer's guides that apply, most specific first. */
    guides?: string[];
};

export type PartUnsupported = PartBase & {
    status: 'unsupported';
    refusal: Refusal;
};

export type Part = PartDefinite | PartCandidates | PartNoData | PartUnsupported;

export type PartStatus = Part['status'];

/** The contract gives no reading for an unknown status. The parts' statuses are closed. */
export type AnswerStatus =
    'definite' | 'candidates' | 'no_data' | 'unsupported' | 'mixed' | 'declined' | OtherString;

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
    as_of: string;
    route?: Route;
};

export type AnswerEntityRequest = {
    text: string;
    role?: 'provider' | 'recipient' | 'place' | 'creditor' | 'debtor';
    members?: boolean;
    /** True for an entity the question leaves out. A source's publisher leaves its source out. Any
     *  other entity is not subtracted, and the answer warns `query_qualifier_dropped`. */
    exclude?: boolean;
} & ({ node?: NodeId; name?: never } | { node?: never; name?: string });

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
    /** Up to eight words that narrow the measure, such as `in fragile states`. The answer binds
     *  each or warns `query_qualifier_dropped`. */
    qualifiers?: string[];
    breakdowns?: string[];
    purpose_codes?: string[];
    quantity?: AnswerQuantity;
};

/** `base` (the quantity divided by, in words) goes only with `rate` or `share`, and `scale` (the
 *  count of people or events, at least 2) only with `per_head_base`. */
export type AnswerQuantity =
    | { form: 'per_person' | 'per_area'; base?: never; scale?: never }
    | { form: 'rate' | 'share'; base?: string; scale?: never }
    | { form: 'per_head_base'; base?: never; scale?: number };

export type AnswerQuestionRequest = {
    question: string;
    route?: boolean;
    skip_cache?: boolean;
};

export type CarriedEntry = {
    axis: RuleAxis;
    option_id: string;
    provenance: 'carried';
    concept?: string;
    origin?:
        | { kind: 'text'; text: string; start: number; end: number }
        | { kind: 'choice'; choice_id: string };
};

export type AnswerContext = {
    user_message?: string;
    carried_entries?: CarriedEntry[];
};

export type AnswerPartsRequest = {
    parts: AnswerPartRequest[];
    context?: AnswerContext;
    skip_cache?: boolean;
};

export type AnswerBaseRequest = {
    base: DatasetOrOldId;
    skip_cache?: boolean;
};

/** Types each member of `Others` that `T` lacks as absent, so a union of such bodies accepts no mix
 *  of them. */
type Only<T, Others> = T & { [K in Exclude<keyof Others, keyof T>]?: never };

/** Exactly one of a question, parts and a base. */
export type AnswerRequest =
    | Only<AnswerQuestionRequest, AnswerPartsRequest & AnswerBaseRequest>
    | Only<AnswerPartsRequest, AnswerQuestionRequest & AnswerBaseRequest>
    | Only<AnswerBaseRequest, AnswerQuestionRequest & AnswerPartsRequest>;

export type Problem = {
    type: string;
    title?: string;
    status: number;
    detail?: string;
    code: string;
    action: Action;
    retry_after?: number;
    /** Any code can gain a cause. */
    cause?: string;
    pointer?: string;
    parameter?: string;
    /** `unauthenticated` with cause `build_over_anonymous_cap` has `rows_estimated` and `cap` where
     *  the rows are over the cap, and `requests_estimated` and `requests_cap` where the source
     *  requests are. */
    params?: ProblemParams;
    alternatives?: Alternative[];
    next?: NextRequest[];
    current?: string;
    trace_id?: string;
};

/** Why an item of a page is refused in a write, or left an id in a read. `pointer` is the item, as
 *  `/items/3`, or its member at fault, as `/items/3/title`. */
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
    /** On a refused write of a page: one problem per item at fault, in page order. */
    items?: ItemProblem[];
    allowance?: string;
    rows_estimated?: number;
    cap?: number;
    requests_estimated?: number;
    requests_cap?: number;
} & Record<string, unknown>;

export type SseAccepted = {
    release?: ReleaseId;
    trace_id?: string;
};

export type SseInterpretation = {
    parts: { index: number; question: string }[];
    route?: Route;
};

export type AnswerEvent =
    | { event: 'accepted'; data: SseAccepted }
    | { event: 'interpretation'; data: SseInterpretation }
    | { event: 'part'; data: Part }
    | { event: 'result'; data: Answer }
    | { event: 'error'; data: Problem };

export type AnswerEventName = AnswerEvent['event'];

export type OptionCoverage = { from: number; to: number };

export type OptionEdit = {
    label: string;
    change: 'set' | 'add' | 'remove';
    prices?: 'current' | 'constant';
    edit: Edit;
};

export type OptionEntity = {
    kind: 'entity';
    id: string;
    label: string;
    party_kind?: 'total' | 'residual' | OtherString;
    coverage?: OptionCoverage;
    rows?: number;
    rows_exact?: boolean;
    /** An entity the role does not bind offers `add` and one it binds `remove`, each beside `set`.
     *  An edit route 5 refuses is left out. */
    edits: OptionEdit[];
};

export type OptionFacet = {
    kind: 'facet';
    id: string;
    label: string;
    coverage?: OptionCoverage;
    rows?: number;
    rows_exact?: boolean;
    edits: OptionEdit[];
};

export type OptionSlot = {
    kind: 'slot';
    id: string;
    label: string;
    rows?: number;
    rows_exact?: boolean;
    parent?: NodeId;
    edits: OptionEdit[];
};

/** `id` is the ISO 4217 code and `label` the plural noun. */
export type OptionCurrency = {
    kind: 'currency';
    id: string;
    label: string;
    roles?: CurrencyRole[];
    current?: ConversionPrices;
    constant?: ConversionPrices;
    edits: OptionEdit[];
};

export type OptionBaseYear = {
    kind: 'base_year';
    id: string;
    label: string;
    edits: OptionEdit[];
    active: boolean;
};

export type OptionItem = OptionEntity | OptionFacet | OptionSlot | OptionCurrency | OptionBaseYear;

export type OptionKind = OptionItem['kind'];

export type OptionOther = { kind: OtherString; id: string; label: string };

export type CurrencyRole = 'provider' | 'recipient' | 'place' | OtherString;

export type ConversionPrices = {
    coverage: { from: number; to: number };
    /** The years with no exchange rate this basis reads. The option's edit then also sets the
     *  window to `coverage`. */
    years_without_rate?: YearSpan[];
    /** Constant prices only: the base years a request takes, ascending. A year between two spans
     *  has no exchange rate. */
    base_years?: YearSpan[];
    base_year?: number;
    /** Whether this currency at this basis is the unit in force. At constant prices
     *  `axis=base_year` marks the stated base year, which can differ from `base_year`. */
    active: boolean;
};

export type OptionPage = {
    items: (OptionItem | OptionOther)[];
    /** True on every page of a listing whose read was cut, or when the edit check of an item here
     *  went unanswered. A reread can list other items, and an item with empty `edits` has none to
     *  offer. */
    partial: boolean;
    next_page_token?: string;
    clear?: Edit;
    /** Why the page leaves figures out: `observations_withdrawn` or `withdrawal_check_failed`. */
    warnings?: Warning[];
};

/** `temporary` lasts until `expires_at`, `kept` while a component or a hold draws on the version,
 *  and `permanent` (made by a citation) for good. An unknown value reads as temporary with no known
 *  expiry. */
export type Retention = 'temporary' | 'kept' | 'permanent' | OtherString;

/** The type cannot refuse `temporary` with no expiry, which the open arm takes as an unknown value. */
export type Retained =
    | { retention: 'temporary'; expires_at: string }
    | { retention: Exclude<Retention, 'temporary'>; expires_at?: never };

/** `data_built_at` says how old the data are: on a derived version the oldest of the versions under
 *  it, while `built_at` is when the calculation ran. Absent where that is not known. */
export type VersionRef = {
    id: VersionId;
    built_at: string;
    data_built_at?: string;
    release?: ReleaseId;
    stale?: boolean;
    href: string;
} & Retained;

export type VersionPage = {
    items: VersionRef[];
    next_page_token?: string;
};

/** An unknown state reads as `pending`. A pending file's rows URL answers 503 `service_unavailable`
 *  with cause `file_pending`. */
export type FileState = 'stored' | 'pending' | OtherString;

/** The size and digest are present once `state` is `stored`. `ready_in` is seconds. */
export type FileDigest = {
    href: string;
    bytes?: number;
    sha256?: string;
    state: FileState;
    ready_in?: number;
};

export type FileLink = {
    href: string;
    state: FileState;
    ready_in?: number;
};

/** The version id is computed from `frame`, the canonical frame. The others have the same rows with
 *  names. */
export type Files = {
    csv?: FileDigest;
    parquet?: FileDigest;
    xlsx?: FileLink;
    bundle?: FileLink;
    frame?: FileDigest;
};

/** `cite_as` is the link a citation of the version prints. A rebuild that returns another `cv_`
 *  adds `requested`, `rows_changed` and `changed`. */
export type VersionFacts = {
    id: VersionId;
    dataset: DatasetRef;
    built_at: string;
    data_built_at?: string;
    release?: ReleaseId;
    rows_sha256: string;
    files: Files;
    cite_as: string;
    /** Present on a version whose rows are a share's. Null where the data declares no unit. */
    amounts_unit?: DescriptionUnit | null;
    requested?: VersionId;
    rows_changed?: boolean;
    changed?: string[];
} & Retained;

export type JobResult = {
    kind: 'version';
    version: VersionId;
    href: string;
    files: Files;
    requested?: VersionId;
    rows_changed?: boolean;
    changed?: string[];
};

export type JobProgress = {
    rows_written: number;
    rows_estimated: number | null;
};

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

/** `done` says whether the job is final, and a final one has `result` or `problem`. */
export type JobOther = JobBase & {
    status: OtherString;
    done: boolean;
    result?: JobResult;
    problem?: Problem;
};

export type Job = JobQueued | JobRunning | JobSucceeded | JobFailed | JobOther;

/**
 * One row of a version, with the CSV's columns. `stat_var` has no `dcid:` prefix, and
 * `stat_var_label` is null where the graph has no name and absent from an older API.
 * Each role, such as `financingRecipient`, is a column with the entity's node id, beside
 * `<role>_label`, `<role>_code`, `<role>_code_system`, `<role>_party_kind`, `<role>_type`,
 * `<role>_party_class` and `<role>_party_whole`. An unknown column is a further dimension of the
 * row.
 */
export type FrameRow = {
    stat_var: string;
    stat_var_label?: string | null;
    time_period: string;
    value: number | null;
    /** The amount a share divides and the one it divides by, in the version's `amounts_unit`. They
     *  are facts of the value, and no dimension of the row. */
    part_value?: number | null;
    whole_value?: number | null;
    unit?: string | null;
    unit_label?: string | null;
    currency?: string | null;
    price_basis?: string | null;
    base_year?: number | null;
    measurementMethod?: string | null;
    measurementMethod_label?: string | null;
    provenance?: string | null;
    provenance_label?: string | null;
    status?: string | null;
    [column: string]: string | number | null | undefined;
};

export type RowPage = {
    items: FrameRow[];
    next_page_token?: string;
};

/** An unknown kind reads as `other`. */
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

export type ComponentKindKnown =
    'line' | 'bar' | 'key_number' | 'table' | 'note' | 'source' | 'page' | 'citation';

/** A component of an unknown kind is shown by its `links.image`, or by id alone. */
export type ComponentKind = ComponentKindKnown | OtherString;

export type ComponentSource = {
    dataset: DatasetRef;
    version?: VersionId;
};

export type ComponentSourceRequest = {
    dataset: DatasetOrOldId;
    version?: VersionId;
};

export type ComponentDrawnOn = {
    version: VersionId;
    retention?: Retention;
    expires_at?: string;
    since?: string;
    /** Whether a live component may not draw the latest data. */
    stale?: boolean;
    stale_reason?:
        | 'series_counted_twice'
        | 'stock_added_over_years'
        | 'share_part_outside'
        | 'unlike_units'
        | 'ratio_added_over_years';
    fallback?: {
        wanted: VersionId;
        /** `labels_unreadable`: the labels of the wanted version's rows could not be read. */
        reason: 'value_unmatched' | 'limit_exceeded' | 'version_incompatible' | 'labels_unreadable';
    } | null;
};

/** `version_data` is the rows of the version drawn on, `version` that version's facts (on a
 *  citation), `rows` the component's own rows, and `image` its picture. */
export type ComponentLinks = {
    version_data?: string;
    version?: string;
    rows?: string;
    image?: string;
};

type ComponentBase = {
    id: ComponentId;
    kind: ComponentKind;
    share_code?: string;
    revision: number;
    /** How a line or bar is shown: as its kind where absent or unknown. */
    view?: ComponentView | OtherString;
    title?: string;
    text?: string;
    source?: ComponentSource;
    select?: Record<string, unknown>;
    layout?: LayoutCard[];
    live?: boolean;
    revisions: { revision: number; created_at: string; version?: VersionId }[];
    published: boolean;
    listed: boolean;
    created_at: string;
};

export type ComponentStored = ComponentBase & {
    items?: ComponentId[];
    drawn_on?: ComponentDrawnOn;
    withdrawn?: true;
};

/** `drawn_on` and `payload` come only with a current drawing. */
export type Component = ComponentBase & {
    items?: (ComponentId | Component)[];
    problems?: ItemProblem[];
    drawn_on?: ComponentDrawnOn;
    history?: { version: VersionId; since: string; revision: number; withdrawn?: true }[];
    warnings?: Warning[];
    /** `ordinal` says that the values are ranks, 1 being first. With `change`, a key number's own,
     *  `rows` also has those of the two periods compared. */
    payload?: {
        rows: FrameRow[];
        ordinal?: true;
        change?: {
            value: number;
            derivation: 'difference' | 'percent_change';
            basis: [string, string];
        };
    };
    description?: Record<string, unknown>;
    citation?: Record<string, unknown>[];
    cite_as?: string;
    links?: ComponentLinks;
};

/** Shows component `from` at its current `revision`. A title, text or view that differs from the
 *  component's, or a note, makes a copy. `note` stands after the component's own text, and an item
 *  has it or a text. A `saved` item stays as it is when the page is made. */
export type ComponentShownRequest = {
    from: ComponentId;
    revision: number;
    saved?: true;
    /** Follows the dataset's latest version, on a copy when its source names one. */
    live?: true;
    title?: string;
    text?: string;
    note?: string;
    view?: ComponentView;
};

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

type ComponentCreateBase = {
    title?: string;
    text?: string;
    select?: Record<string, unknown>;
    items?: (ComponentId | ComponentShownRequest | ComponentItemRequest)[];
    view?: ComponentView;
    layout?: LayoutCard[];
    listed?: boolean;
};

/** A citation names its source's dataset and version and takes no `published`. A page names its
 *  items. Every other kind but a note names its source. */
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
