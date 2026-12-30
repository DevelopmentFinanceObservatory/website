/**
 * Search types for what stored shares and old links hold.
 *
 * The v1 wire types come from `v1Wire.ts`. This file re-exports the ones the site names, and adds
 * the entry members that v1 answers carried and the starting points the page shows.
 *
 * String enums on the wire are open unions, so a value outside the named set typechecks. `Known`
 * closes one where the site writes a value; code that reads one handles the unknown case.
 */

import type * as wire from './v1Wire.ts';

/** The closed part of an open wire enum, holding the values this release names and omitting the
 *  `string` tail a newer server may fill. */
export type Known<T> = T extends string ? (string extends T ? never : T) : T;

/** True when `key` is one of `map`'s own keys, which narrows an open wire value to the closed
 *  set a site map covers. */
export function hasKey<K extends string>(map: Record<K, unknown>, key: string): key is K {
    return Object.hasOwn(map, key);
}

// ---------------------------------------------------------------------------
// Wire types
// ---------------------------------------------------------------------------

export type {
    Assumption,
    EntityGroup,
    GraphRef,
    ResubmitParsedEntry as DatasetParsedEntry,
    RequestedOperation as Operation,
} from './v1Wire.ts';

/** The flat role a resolved entity plays: the subject role or a flow direction. */
export type EntityRoleKey = 'observationAbout' | 'origin' | 'destination';

/** Who the data on a provenance comes from: the Observatory, Data Commons by Google, or the UN
 *  System Data Commons. */
export type DataCommonsRef = wire.DataCommonsRef;

/** Why a question was declined. */
export type DeclinedReason = 'out_of_scope' | 'requires_analysis';

/** What an assumption fills: a corrected name, a declared default, an open flow role, or the place
 *  scope. */
export type AssumptionKind = Known<wire.Assumption['kind']>;

// ---------------------------------------------------------------------------
// Identity
// ---------------------------------------------------------------------------

/** What a part's question asked of its measure and window, and the datasets and organisations
 *  it excluded (`PartAsked`), as the API gave it. */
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
 *  (`PartOrigin`), as the API gave it. */
export type PartOrigin = {
    identity: wire.BaseIdentity;
    entity_groups?: Record<string, wire.EntityGroup> | null;
    assumptions?: wire.Assumption[];
    asked: PartAsked;
    publishers?: { ref: string; label: string }[];
    /** the spec_ids the origin's listed sources answer */
    offers?: string[];
};

/** The members an entry carries beside its v1 wire members: the part's origin, its
 *  question's asked, and the provenances its sources exclude. */
type EntryCarried = {
    origin?: PartOrigin | null;
    asked?: PartAsked | null;
    excluded_sources?: string[];
};

/** A dataset_resubmit identity entry. */
export type DatasetIdentityEntry = wire.ResubmitIdentityEntry & EntryCarried;

/** What the page renders of a catalogue or declined answer. The starting
 *  point the page shows from its own catalogue carries only these. */
export type PartlessAnswer =
    | { kind: 'catalogue'; scope: { place?: wire.GraphRef | null } }
    | { kind: 'declined'; reason: DeclinedReason; scope: { place?: wire.GraphRef | null } };
