/**
 * The v1 bodies the site reads: the parts of an answer that stored search shares hold, the
 * `/api/datasets` documents that old downloads and version links read, and the refusals of both.
 * The API client types `/v2` alone, so these are written by hand, with only the members the site
 * reads or posts. An object the site passes through unread is typed `object`.
 *
 * String enums are open unions, so a value outside the named set typechecks.
 */

/** Any string outside a named set, kept apart from its literals. */
type OtherString = string & {};

export type GraphRef = {
    ref: string;
    label: string;
};

export type DataCommonsRef = {
    id: 'dfo' | 'base' | 'un_system' | OtherString;
    label: string;
};

// ---------------------------------------------------------------------------
// Answers: what a stored share or snapshot holds of each part
// ---------------------------------------------------------------------------

export type Assumption = {
    kind: 'name_corrected' | 'declared_default' | 'open_role' | 'place_scope' | OtherString;
    binding_ref: string;
    text: string;
    refs?: string[];
    asked?: string | null;
};

export type EntityGroup = {
    ref?: string | null;
    label: string;
    entity_type?: string | null;
    total?: string | null;
};

export type RequestedOperation = {
    verb:
        | 'rank'
        | 'aggregate'
        | 'growth'
        | 'share_of'
        | 'explain'
        | 'forecast'
        | 'report'
        | OtherString;
    phrase: string;
    over?: 'place' | 'origin' | 'destination' | 'category' | 'year' | OtherString | null;
    target_year?: number | null;
};

export type IdentityBindingValue = {
    state: 'value';
    ref: string;
};

export type IdentityBindingSet = {
    state: 'set';
    refs: string[];
};

export type IdentitySlot = {
    property: string;
    binding:
        | IdentityBindingValue
        | IdentityBindingSet
        | { state: 'unbound' }
        | { state: 'exact'; ref: string };
};

export type BaseIdentity = {
    identity_version?: 'spec1';
    shape:
        | {
              kind: 'statvar_schema';
              population_type?: string | null;
              measured_property?: string | null;
              stat_type?: string | null;
              measurement_qualifier?: string | null;
              measurement_denominator?: { ref: string } | object | null;
          }
        | { kind: 'stat_var'; id: string };
    slots: IdentitySlot[];
    entities?: Record<string, string[]>;
    requested_window: { kind: 'all' } | { kind: 'latest' } | { kind: 'range' };
    facets?: Record<string, object> | null;
};

export type ParsedPart = {
    variable_text: string;
    entities?: { text: string; role_text?: string | null; dcid?: string | null }[] | null;
};

// ---------------------------------------------------------------------------
// Resubmit entries, which edited links and stored shares hold
// ---------------------------------------------------------------------------

export type ResubmitIdentityEntry = {
    entry_kind: 'identity';
    variable_text: string;
    identity: BaseIdentity;
    entity_groups?: Record<string, EntityGroup> | null;
    operations?: RequestedOperation[];
    assumptions?: Assumption[] | null;
};

export type ResubmitParsedEntry = {
    entry_kind: 'parsed';
    part: ParsedPart;
};

// ---------------------------------------------------------------------------
// Datasets: versions, their files and the operations that build them
// ---------------------------------------------------------------------------

export type DefinitionModel = {
    schema_version: number;
    spec_id: string;
    identity: Record<string, unknown>;
};

export type ArtifactEntryModel = {
    artifact_digest: string;
    rendering: Record<string, unknown>;
    tier: string;
    url: string;
};

export type Manifest = {
    definition: DefinitionModel;
    content_version: string;
    artifacts: ArtifactEntryModel[];
};

export type MintOptions = {
    format?: 'csv' | 'xlsx' | 'parquet' | OtherString;
    bundle?: boolean;
    columns?: string[] | null;
    pivot?: object | null;
    groupby?: object | null;
    layout?: 'frame' | null;
    without_party_totals?: boolean;
};

export type PinRequest = {
    schema_version?: 1;
    artifact_digest: string;
};

export type OperationProgress = {
    rows_written: number;
    estimate_rows: number;
};

export type OperationEnvelope = {
    operation_id: string;
    status: 'pending' | 'running' | 'done' | 'failed' | OtherString;
    poll?: string | null;
    retry_after_ms?: number | null;
    progress?: OperationProgress | null;
};

export type OperationResource = {
    operation: OperationEnvelope;
    manifest?: Record<string, unknown> | null;
};

// ---------------------------------------------------------------------------
// Refusals
// ---------------------------------------------------------------------------

export type ProblemDetails = {
    title: string;
    detail: string;
    code: string;
    retryable: boolean;
};
