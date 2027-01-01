/**
 * The v1 bodies the site reads, written by hand because the API client types `/v2` alone. They name
 * only the members the site reads or posts, and an object passed through unread is typed `object`.
 * String enums are open unions, so a value outside the named set typechecks.
 */

type OtherString = string & {};

export type GraphRef = {
    ref: string;
    label: string;
};

export type DataCommonsRef = {
    id: 'dfo' | 'base' | 'un_system' | OtherString;
    label: string;
};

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

export type ProblemDetails = {
    title: string;
    detail: string;
    code: string;
    retryable: boolean;
};
