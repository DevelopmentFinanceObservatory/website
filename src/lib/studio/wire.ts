/**
 * The Studio v1 wire contract, a TypeScript mirror of the models in
 * `services/harness/src/harness/wire/` of the dfo-ai repository, which `docs/studio-contract-v1.md`
 * there describes. Requests are discriminated on `kind`, frames on `event`. The server refuses
 * unknown fields, so a request has exactly the named members.
 */

import { asRecord } from '../asRecord.ts';
import type { Warning } from '../search/v2/types.ts';
import type { YearSpan } from '../yearSpans.ts';
import type { PayloadUnit } from './payload.ts';

export type SpecRef = { spec_id: string; content_version: string };

export type Source = {
    id: string;
    name: string;
    licence: string;
    publisher?: string | null;
    url?: string | null;
    retrieved?: string | null;
    // The graph's provenance dcid. The platform's sources have it beside their minted `src_` id;
    // the harness's sources use the dcid as their id.
    ref?: string | null;
};

/** `partial` is reported in part and `projected` is a forecast. `served` is false when the period
 *  was held back from the card's data. */
export type HeldPeriod = {
    status: 'partial' | 'projected';
    start: string;
    end: string;
    served: boolean;
    source_name: string | null;
    share: number | null;
    basis: 'value' | 'series' | null;
    against: string | null;
};

export type Freshness = {
    data_through: string;
    last_refreshed: string;
    partial_period: boolean;
    next_expected?: string | null;
    held?: HeldPeriod[];
};

const heldText = (value: unknown): string | null =>
    typeof value === 'string' && value.trim() !== '' ? value : null;

/** An entry without a status, a start or an end is dropped. */
export const readHeld = (value: unknown): HeldPeriod[] =>
    (Array.isArray(value) ? value : []).flatMap((entry: unknown): HeldPeriod[] => {
        const record = asRecord(entry);
        const status = record?.['status'];
        const start = heldText(record?.['start']);
        const end = heldText(record?.['end']);

        if ((status !== 'partial' && status !== 'projected') || !start || !end) {
            return [];
        }

        const share = record?.['share'];
        const basis = record?.['basis'];

        return [
            {
                status,
                start,
                end,
                served: record?.['served'] === true,
                source_name:
                    heldText(record?.['source_name']) ??
                    heldText(record?.['source']) ??
                    heldText(record?.['provenance']),
                share: typeof share === 'number' && Number.isFinite(share) ? share : null,
                basis: basis === 'value' || basis === 'series' ? basis : null,
                against: heldText(record?.['against']),
            },
        ];
    });

export type WireWarning = {
    code: string;
    severity: 'info' | 'warn' | 'degraded';
    message: string;
    part_index?: number | null;
    spec_id?: string | null;
};

export type Provenance = {
    inputs: SpecRef[];
    sources: Source[];
    freshness: Freshness;
    warnings: WireWarning[];
    generated_at: string;
    citation: string;
    execution_ref?: string | null;
    refreshed_from?: number | null;
};

export type Attribution = {
    label: string;
    source_count: number;
    indicator_count: number;
    source_detail_url?: string | null;
};

export type ErrorCode =
    | 'schema_invalid'
    | 'binding_invalid'
    | 'constraint_violation'
    | 'unsupported_component_type'
    | 'unsupported_version'
    | 'edit_conflict'
    | 'not_found'
    | 'resource_exhausted'
    | 'transient_unavailable'
    | 'rate_limited'
    | 'cancelled'
    | 'capability_unavailable';

export type RetryMode =
    'correct_and_retry' | 'refresh_then_retry' | 'retry_after_delay' | 'do_not_retry';

/** For a conversation stored before `/v2` datasets, which converts on its first request. After
 *  `conversation_converting`, ask again once after `retry_after_seconds`. After
 *  `conversation_unconvertible` the user starts a new one, and after `dataset_history_only`
 *  searches again. */
export type ConversionConstraintId =
    'conversation_converting' | 'conversation_unconvertible' | 'dataset_history_only';

export type ToolError = {
    error: ErrorCode;
    retry: RetryMode;
    detail: string;
    constraint_id?: string | null;
    pointer?: string | null;
    fix?: string | null;
    retry_after_seconds?: number | null;
};

/** `current_plan` is the `plan.proposed` frame of the plan now awaiting an answer, exactly as the
 *  stream sent it. Absent only for a pause stored before the harness kept cards. */
export type PlanRevisionStaleError = ToolError & { current_plan?: PlanProposed | null };

export type ComponentType =
    | 'stat_card'
    | 'line_chart'
    | 'bar_chart'
    | 'scatter_chart'
    | 'table'
    | 'note_user'
    | 'note_narration'
    | 'source_card';

export type SeriesChange = {
    from_period: string;
    to_period: string;
    absolute?: number | null;
    percent?: number | null;
};

export type FactSeries = {
    id: string;
    label: string;
    point_count: number;
    coordinates?: Record<string, string> | null;
    first?: number | null;
    last?: number | null;
    change?: SeriesChange | null;
};

export type FactSummary = {
    component_id: string;
    revision: number;
    series: FactSeries[];
    attribution: Attribution;
    window?: { start: string; end: string } | null;
    // Whether the window stays as published or moves with new data, and N for the latest N periods.
    period_mode?: 'fixed' | 'rolling';
    period_start?: string;
    period_end?: string;
    latest_periods?: number;
    period_grain?: 'year' | 'month' | 'day';
    unit?: PayloadUnit | null;
    series_truncated?: { showing: number; total: number } | null;
    countries?: string[] | null;
};

export type LayoutHint = { type: 'row' | 'comparison'; members: string[] };

export type CardMeta = {
    subtitle?: string | null;
    description?: string | null;
    x_label?: string | null;
    y_label?: string | null;
    // Client-owned; the server stores it verbatim and never interprets it.
    style?: Record<string, unknown> | null;
};

export type CompositionBlock = {
    component_id: string;
    revision: number;
    type: ComponentType;
    title: string;
    pinned?: boolean | null;
    meta?: CardMeta | null;
};

export type CompositionManifest = {
    composition_id: string;
    revision: number;
    actor: 'user' | 'model';
    blocks: CompositionBlock[];
    counts: { all: number; stats: number; charts: number; tables: number; notes: number };
    layout_hints?: LayoutHint[] | null;
};

export type ComponentRef = {
    component_id: string;
    revision: number;
    intent: 'follow_up' | 'edit';
};

export type SeedStep = {
    verb: 'rank' | 'aggregate' | 'growth' | 'share_of' | 'explain' | 'forecast' | 'report';
    phrase: string;
    over?: 'place' | 'origin' | 'destination' | 'category' | 'year' | null;
    period?: number | null;
};

/** Copied from the Search part. The harness refuses a seed with any other member. */
export type Seed = {
    dataset: { id: string; href?: string };
    steps: SeedStep[];
};

/** A clicked `ApplyChoiceSuggestion`, echoed whole. `turn` is the turn whose answer offered the
 *  chip, from 1, and `spec_id` the reading it switches. */
export type ApplyChoice = {
    choice_id: string;
    option_id: string;
    turn: number;
    spec_id: string;
};

export type UnitPrices = 'current' | 'constant';

/** `base_years` are the base years its constant prices take, ascending, set only when `constant` is
 *  among `prices`; a year between two spans has no exchange rate. An offer from before `/v2`, as
 *  stored cards have it, states only the first and last year. */
export type UnitCurrency = {
    code: string;
    name: string;
    prices: UnitPrices[];
    base_years?: YearSpan[] | null;
    base_year_min?: number | null;
    base_year_max?: number | null;
};

/** `base_year` is set when the basis is constant, and only then. */
export type UnitChoice = {
    currency: string;
    prices: UnitPrices;
    base_year?: number | null;
};

export type UnitOffer = {
    currencies: UnitCurrency[];
    presets: string[];
    start: UnitChoice;
};

/** Sent only for a card that reads from one convertible spec. `offer.start` is the card's current
 *  unit. */
export type UnitChange = {
    spec_id: string;
    offer: UnitOffer;
};

/** `turn` is the turn whose answer drew the card, from 1, and `spec_id` the reading it shows.
 *  Refused 422 `scope_choice_stale` when the card is gone or reads another spec, and 422
 *  `request_invalid` for a unit outside the offer. */
export type ApplyUnit = {
    component_id: string;
    spec_id: string;
    turn: number;
    unit: UnitChoice;
};

/** `start_year` and `end_year` are what the card draws, and `first_year` and `last_year` what its
 *  data has. `missing_years` is absent when none is missing or the source states none. `single`
 *  marks a card that draws one year, so its `start_year` and `end_year` are equal. */
export type WindowOffer = {
    start_year: number;
    end_year: number;
    first_year: number;
    last_year: number;
    missing_years?: number[] | null;
    single?: boolean | null;
};

export type PlaceOption = { id: string; label: string };

/** `role` is as the card's spec names it (`observationAbout`, `origin`, `destination`). `max` is
 *  the most places it can draw, absent on a card stored before it was kept. `label` is absent where
 *  the data names none. The places it can change to are read on demand (`PlacesOptions`). */
export type PlacesOffer = {
    role: string;
    multiple: boolean;
    chosen: PlaceOption[];
    max?: number;
    label?: PlacesLabel;
};

export type PlacesLabel = { singular?: string; plural?: string };

export type CardChanges = {
    spec_id: string;
    window?: WindowOffer | null;
    places?: PlacesOffer[] | null;
};

export type WindowChange = { kind: 'window'; start_year: number; end_year: number };

export type PlacesChange = { kind: 'places'; role: string; entities: string[] };

export type CardChange = WindowChange | PlacesChange;

/** Refused 422 with pointer `/apply_change`: `scope_choice_stale` when the card is off the canvas
 *  or reads another spec, `change_not_offered` for a value outside the offer or the one the card
 *  shows, `change_no_data` for years its data has none of. A places change can also be refused 503
 *  `place_options_unavailable`. Every change replaces the card under a new id, so `component_id`
 *  tells a stale request. */
export type ApplyChange = { component_id: string; spec_id: string; change: CardChange };

/** In Search's order. `truncated` when Search listed more than the harness returns. The card's
 *  chosen places may be among them. */
export type PlacesOptions = {
    component_id: string;
    role: string;
    options: PlaceOption[];
    truncated: boolean;
};

export type ClientFeature = 'unit_question' | 'multi_select' | 'session_title';

export type PromptSource = 'example' | 'availability' | 'search_example';

export type TurnRequest = {
    kind: 'turn.request';
    schema_version: 1;
    conversation_id: string;
    /** Absent only beside `apply_choice`, `apply_unit` or `apply_change`. */
    message?: string;
    /** What the user typed, on a turn whose `message` opens with a recap. `earlier` has up to ten
     *  questions before it, oldest first. The harness names the session from these. */
    authored?: { message: string; earlier: string[] };
    prompt_source?: PromptSource;
    surface?: 'studio' | 'download' | 'embed';
    component_ref?: ComponentRef | null;
    /** One per definite part of the Search result, so 1 to 6. */
    seed_spec?: Seed[] | null;
    auto_add?: boolean;
    /** A clicked chip, applied to the reading the answer used, with no search. It comes without
     *  `message`, `seed_spec` or `component_ref`. A chip that no longer applies is refused 422 with
     *  `pointer: "/apply_choice"` and a `detail` to show. */
    apply_choice?: ApplyChoice | null;
    /** The turn the request follows, 0 before the first. A request whose turn is not the latest is
     *  refused 409 `turn_moved` and begins no turn, so of two pages sending the same new question
     *  one begins it. */
    after_turn?: number | null;
    apply_unit?: ApplyUnit | null;
    apply_change?: ApplyChange | null;
    /** The harness keeps the set the latest request declared. */
    client_features?: ClientFeature[];
    /** Hold a removal's `composition.updated` until after the turn's next drawing line. */
    hold_removals?: boolean;
};

export type InterruptDecision = 'approve' | 'amend' | 'reject' | 'switch' | 'answer' | 'skip';

export type InterruptResponse = {
    kind: 'interrupt.response';
    schema_version: 1;
    conversation_id: string;
    interrupt_id: string;
    decision: InterruptDecision;
    // Amendment text (`amend`), or the option id or free text that answers a legacy single-question
    // elicitation frame.
    payload?: string;
    // One answer per question, keyed by the frame's question ids exactly. Sent with `answer` only.
    answers?: Record<string, ElicitationAnswer>;
    // `plan_revision` is the `revision` of the plan the user saw, and `approve` sends it alone. A
    // stale one is refused 409 `plan_revision_stale`, and an option not offered or offered as
    // unavailable 422 `switch_option_unavailable`.
    choice_id?: string;
    option_id?: string;
    plan_revision?: string;
    unit?: UnitChoice;
    // Replaces the set the conversation keeps, for the questions the resumed turn asks next.
    client_features?: ClientFeature[];
    hold_removals?: boolean;
};

export type OptionsAnswer = { kind: 'options'; option_ids: string[] };

export type UnitAnswer = { kind: 'unit' } & UnitChoice;

export type ElicitationAnswer =
    | { kind: 'option'; option_id: string }
    | OptionsAnswer
    | UnitAnswer
    | { kind: 'text'; text: string }
    | { kind: 'skipped' };

export type MutationOperation =
    | { op: 'add'; component_id: string }
    | { op: 'reorder'; order: string[] }
    | { op: 'remove'; component_id: string }
    | { op: 'pin'; component_id: string }
    | { op: 'unpin'; component_id: string }
    | { op: 'set_layout_hints'; layout_hints: LayoutHint[] | null }
    | { op: 'set_card_meta'; component_id: string; meta: CardMeta };

export type CompositionMutation = {
    kind: 'composition.mutate';
    schema_version: 1;
    conversation_id: string;
    composition_id?: string | null;
    operations: MutationOperation[];
    expected_revision?: number | null;
};

/** The harness answers 200 `turn_moved` and stops nothing when the conversation's latest turn is
 *  not `turn_index`. */
export type CancelRequest = {
    kind: 'turn.cancel';
    schema_version: 1;
    conversation_id: string;
    turn_index?: number;
};

/** Carries on the open turn `turn_index` when it is running and no stream reads it. The response is
 *  a new SSE stream. */
export type ResumeRequest = {
    kind: 'turn.resume';
    schema_version: 1;
    conversation_id: string;
    turn_index: number;
    hold_removals?: boolean;
};

export type PlanStep = {
    id: string;
    label: string;
    description?: string | null;
    gives_answer?: boolean | null;
};

/** A `partial` option covers only `years` (inclusive `[first, last]` ranges), and an `unavailable`
 *  one says why in `reason`, in reader copy. A planner decision's options are all `available`. */
export type PlanDecisionOption = {
    option_id: string;
    label: string;
    status: 'available' | 'partial' | 'unavailable';
    reason: string | null;
    years: [number, number][] | null;
};

export type DecisionKind =
    'unit' | 'window' | 'places' | 'sector' | 'region' | 'measure_basis' | 'provider' | 'count';

export type PlanDecision = {
    id: string;
    question: string;
    chosen: string;
    reason: string;
    resolved_by: 'default' | 'user';
    alternatives?: string[] | null;
    // Set on a decision the user can switch. A scope choice's `choice_id` is built from the
    // requirement and the axis, so it stays across a conversation's switches. A planner decision's
    // is `decision/<slot>`, and switching it replans with the pick kept.
    choice_id?: string | null;
    options?: PlanDecisionOption[] | null;
    active_option_id?: string | null;
    // A unit row's offer. Set only beside `choice_id`, whose `options` are then whole units.
    unit?: UnitOffer | null;
    // Step ids repeat across a conversation's plans, so the pair of plan and step names a step.
    step_ids?: string[] | null;
    kind?: DecisionKind | null;
};

export type PlanAction = 'approve' | 'amend' | 'reject' | 'switch';

export type PlanMoved = {
    choice_id: string;
    from_label: string;
    to_label: string;
    reason: string;
};

export type PlanRequirement = {
    id: string;
    kind: string;
    sentence: string;
    decision_ids?: string[];
};

export type PlanOperation = {
    id: string;
    kind: string;
    sentence: string;
    requirement_id?: string | null;
};

export type PlanAsk = {
    ask: string;
    answered_by?: string[];
    declined?: string | null;
    not_computed?: string | null;
};

export type PlanProposed = {
    event: 'plan.proposed';
    seq: number;
    interrupt_id: string;
    plan_version_id: string;
    version: number;
    title: string;
    steps: PlanStep[];
    // `switch` is listed only when some decision has a `choice_id` with another available option.
    actions: PlanAction[];
    depth?: 'shallow' | 'standard' | 'deep' | null;
    decisions?: PlanDecision[] | null;
    // The plan's approval key, distinct from the integer `version`. A `switch` echoes it as
    // `plan_revision`.
    revision?: string | null;
    requirements?: PlanRequirement[] | null;
    operations?: PlanOperation[] | null;
    asks?: PlanAsk[] | null;
    moved?: PlanMoved[] | null;
    summary?: string | null;
    // Set on the plan re-offered after a switch that did not apply.
    switch_failed?: PlanSwitchFailed | null;
    // One reader sentence per decision that qualifies the answer. Absent from an older harness.
    caveats?: string[] | null;
};

/** `retryable` is false for a failure that would repeat, and absent from an older harness. A switch
 *  stopped through `/cancel` has `code: "switch_cancelled"` and `retryable: true`. */
export type PlanSwitchFailed = {
    choice_id: string;
    option_id: string;
    code: string;
    reason: string;
    retryable?: boolean | null;
};

export type PlanApprovedStep = { id?: string | null; label: string; gives_answer?: boolean | null };

export type PlanApprovedChoice = {
    choice_id?: string;
    question: string;
    chosen: string;
    changed_from?: string | null;
    step_ids?: string[] | null;
    kind?: DecisionKind | null;
};

/** Sent once on the `approve` answer, before the resumed run's first frame. */
export type PlanApproved = {
    event: 'plan.approved';
    seq: number;
    plan_version_id: string;
    version: number;
    revision?: string | null;
    title: string;
    summary?: string | null;
    steps: PlanApprovedStep[];
    choices: PlanApprovedChoice[];
    caveats?: string[] | null;
};

export type StepProgress = { completed: number; total: number };

export type ActivityStepFrame = {
    event: 'activity.step';
    seq: number;
    step_id: string;
    label: string;
    status: 'pending' | 'running' | 'complete' | 'failed' | 'skipped';
    detail?: string | null;
    tool?: string | null;
    duration_ms?: number | null;
    produced?: { component_id: string; revision: number } | null;
    progress?: StepProgress | null;
    // The approved plan and the step this line runs, both or neither.
    plan_version_id?: string | null;
    plan_step_id?: string | null;
    coming?: ComingEntry[] | null;
    expected_cards?: ExpectedCard[] | null;
};

export type ExpectedCard = { type: 'line_chart' | 'bar_chart' | 'stat_card' | 'table' };

export type ComingEntry = { placeholder_id: string; type: string; title: string };

export type PlanStepLink = { plan_version_id: string; plan_step_id: string };

export type CreatedFrom = {
    step_id: string;
    message_seq?: number | null;
    plan_version_id?: string | null;
    plan_step_id?: string | null;
    placeholder_id?: string | null;
};

export type ComponentCreated = {
    event: 'component.created';
    seq: number;
    component_id: string;
    revision: number;
    type: ComponentType;
    catalog_version: string;
    min_catalog_version: string;
    payload: Record<string, unknown>;
    fact_summary: FactSummary;
    provenance: Provenance;
    created_from?: CreatedFrom | null;
    unit_change?: UnitChange | null;
    card_changes?: CardChanges | null;
    // The card this one replaces in its slot. The page keeps the old card's turn, pin, place, size,
    // title and note on the new id.
    replaces?: string | null;
    warnings?: Warning[] | null;
    // From a v2 component's body, unread. An /api card's is in its payload.
    description?: unknown;
};

export type ComponentRevised = {
    event: 'component.revised';
    seq: number;
    component_id: string;
    revision: number;
    changed: string[];
    fact_summary: FactSummary;
    // Absent when only presentation fields moved.
    payload?: Record<string, unknown> | null;
    // `null` removes the offer. Absent leaves it to `reviseWidget`'s rule.
    card_changes?: CardChanges | null;
    // They replace the card's, so an empty or absent list clears them.
    warnings?: Warning[] | null;
    description?: unknown;
};

export type ElicitationOption = {
    id: string;
    label: string;
    description?: string | null;
    recommended?: boolean;
};

export type ElicitationInput = 'single_select' | 'multi_select' | 'text' | 'unit';

export type ElicitationQuestion = {
    id: string;
    question: string;
    input: ElicitationInput;
    options?: ElicitationOption[] | null;
    allow_free_text?: boolean;
    // This question alone may be left to DFO (`{kind: "skipped"}`).
    skippable?: boolean;
    rationale?: string | null;
    // Set when `input` is `unit`, and only then. Such a question takes no free text.
    unit?: UnitOffer | null;
};

export type ElicitationRequest = {
    event: 'elicitation.request';
    seq: number;
    interrupt_id: string;
    questions: ElicitationQuestion[];
    // The whole pause may be dismissed with `decision: "skip"`.
    skippable?: boolean;
    progress?: StepProgress | null;
};

/** From a harness that predates `questions`. Answered with `payload`, not `answers`. */
export type LegacyElicitationRequest = {
    event: 'elicitation.request';
    seq: number;
    interrupt_id: string;
    question: string;
    input: ElicitationInput;
    options?: ElicitationOption[] | null;
    allow_free_text: boolean;
    skippable: boolean;
    progress?: StepProgress | null;
    rationale?: string | null;
};

export type SuggestionItem = { label: string; prompt: string };

/** A click sends `apply_choice` and no message. `turn` is the turn whose answer offers the chip,
 *  from 1. */
export type ApplyChoiceSuggestion = {
    kind: 'apply_choice';
    label: string;
    choice_id: string;
    option_id: string;
    turn: number;
    spec_id: string;
};

export type StudioFrame =
    | { event: 'message.delta'; seq: number; text: string }
    | { event: 'message.complete'; seq: number; text: string }
    | PlanProposed
    | PlanApproved
    | {
          event: 'plan.versioned';
          seq: number;
          plan_version_id: string;
          version: number;
          supersedes: string;
          changed?: string[] | null;
      }
    | ActivityStepFrame
    | ComponentCreated
    | ComponentRevised
    | { event: 'composition.updated'; seq: number; manifest: CompositionManifest }
    | ElicitationRequest
    | LegacyElicitationRequest
    | { event: 'suggestions'; seq: number; items: (SuggestionItem | ApplyChoiceSuggestion)[] }
    | { event: 'session.title'; seq: number; title: string }
    | { event: 'error'; seq: number; error: ToolError }
    | {
          event: 'done';
          seq: number;
          trace_id: string;
          composition?: CompositionManifest | null;
          // Set when the user's `amend` text asked a different question, which the page sends as
          // the next turn.
          new_question?: string | null;
      };

export type TurnStatus = 'running' | 'paused' | 'done' | 'failed' | 'cancelled' | 'abandoned';

/** Marks a turn that changed one card in place. `component_id` is the card the request named. */
export type CardChangeMark = {
    component_id: string;
    kind: 'unit' | 'window' | 'places';
    role?: string | null;
};

/** `user_message` is the prompt as a closed turn's record words it, so a page can show a turn it
 *  never had. `lease_live` says a stream has the turn now, on some instance, and
 *  `retry_after_seconds` is then the most its lease has left. */
export type TurnState = {
    index: number;
    status: TurnStatus;
    trace_id: string;
    user_message?: string;
    approved?: PlanApproved[] | null;
    card_change?: CardChangeMark | null;
    lease_live: boolean;
    retry_after_seconds?: number | null;
};

/** `unit_change`, `card_changes`, `replaces` and the plan step are as its `component.created` frame
 *  had them. A card an older harness stored has none of them. */
export type StoredCard = {
    component_id: string;
    type: string;
    title: string;
    revision: number;
    fact_summary?: FactSummary | null;
    unit_change?: UnitChange | null;
    card_changes?: CardChanges | null;
    replaces?: string | null;
    plan_version_id?: string | null;
    plan_step_id?: string | null;
};

/** `reply` is empty when the turn had none. `error` is the code a turn that did not end cleanly
 *  closed on. `new_question` is the question the turn set its plan aside for. */
export type ClosedTurn = {
    turn_index: number;
    user_message: string;
    reply: string;
    component_ids: string[];
    // In the order of `component_ids`, for the ids the conversation has a card for. Absent from an
    // older harness.
    cards?: StoredCard[];
    approved?: PlanApproved[] | null;
    error?: string | null;
    new_question?: string | null;
    card_change?: CardChangeMark | null;
};

export type PendingPause = {
    interrupt_id: string;
    kind: 'plan' | 'elicitation';
    frames: StudioFrame[];
};

/** `turn` is absent before the first turn. `closed_since` has the closed turns after the request's
 *  `since`, oldest first, at most 3. `closed_total` is the index of the last closed turn. */
export type ConversationRead = {
    conversation_id: string;
    turn?: TurnState | null;
    closed_since: ClosedTurn[];
    closed_total?: number;
    pause?: PendingPause | null;
    manifest?: CompositionManifest | null;
    title?: string | null;
};
