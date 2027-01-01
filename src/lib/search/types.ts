/**
 * Search types for what stored shares and old links contain.
 * String enums on the wire are open unions, so a value outside the named set typechecks. `Known`
 * closes one where the site writes a value, and code that reads one handles the unknown case.
 */

import type * as wire from './v1Wire.ts';

/** The named values of an open wire enum, without the `string` tail a newer server may fill. */
type Known<T> = T extends string ? (string extends T ? never : T) : T;

export function hasKey<K extends string>(map: Record<K, unknown>, key: string): key is K {
    return Object.hasOwn(map, key);
}

export type {
    Assumption,
    EntityGroup,
    GraphRef,
    ResubmitParsedEntry as DatasetParsedEntry,
    RequestedOperation as Operation,
} from './v1Wire.ts';

export type DataCommonsRef = wire.DataCommonsRef;

export type DeclinedReason = 'out_of_scope' | 'requires_analysis';

export type AssumptionKind = Known<wire.Assumption['kind']>;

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

export type PartOrigin = {
    identity: wire.BaseIdentity;
    entity_groups?: Record<string, wire.EntityGroup> | null;
    assumptions?: wire.Assumption[];
    asked: PartAsked;
    publishers?: { ref: string; label: string }[];
    offers?: string[];
};

type EntryCarried = {
    origin?: PartOrigin | null;
    asked?: PartAsked | null;
    excluded_sources?: string[];
};

export type DatasetIdentityEntry = wire.ResubmitIdentityEntry & EntryCarried;

export type PartlessAnswer =
    | { kind: 'catalogue'; scope: { place?: wire.GraphRef | null } }
    | { kind: 'declined'; reason: DeclinedReason; scope: { place?: wire.GraphRef | null } };
