/**
 * `dataset_resubmit`'s `entries` list, built from the run's current parts.
 *
 * Pure: no React, no store, no fetch. Every edit action (editSlot, editWindow,
 * editEntity, editFacet, editMeasure, pickCandidate, editShared) builds one
 * `entries` list this way and posts it through the door. See useSearchRun.ts
 * for the wiring.
 *
 * Each part posts the entry the API put on it (`Part.entry`), which
 * reproduces its answer with its origin, the question's asked, its
 * operations, assumptions and excluded sources. An edit replaces that
 * entry's `identity` and nothing else, and the door decides whether the
 * edited part keeps its origin. A pick of a candidates reading posts the
 * reading's ready entry (`CandidatesPart.reading_entries`) verbatim. While a
 * part has no entry the run offers no edit (`editsPostable`).
 */

import type {
    Assumption,
    BaseIdentity,
    DatasetIdentityEntry,
    DatasetResubmitEntry,
    EntityGroup,
    HydratedPart,
    Operation,
    Spec,
} from './types.ts';
import { knownPart } from './types.ts';

/**
 * How `buildDatasetEntries` deviates from "every part's own entry":
 * - `{ index, entry }` replaces the entry at one index outright. An identity
 *   edit (`identityEdit`) hands in its part's entry with the identity
 *   replaced; a pick hands in the reading's ready entry; a source row hands
 *   in its request's entry.
 * - `{ rewriteIdentity }` is editShared's fan-out: the same axis rewritten in
 *   every identity entry's `identity` (never a candidates, placeholder or
 *   parsed entry), in one list, so one post carries every part's edit.
 *
 * A caller may pass more than one override (an array): each applies in turn
 * over the previous step's result, so a later one wins where two touch the
 * same index. useSearchRun.ts's edit lane needs this to chain a post that's
 * already carrying a still-unconfirmed edit: a second edit landing before
 * the first returns keeps both. Permalink replay needs it to apply every
 * stored edit at its own index in one post.
 */
export type DatasetEntriesOverride =
    | { index: number; entry: DatasetResubmitEntry }
    | { rewriteIdentity: (identity: BaseIdentity, part: HydratedPart) => BaseIdentity };

/** A Spec's named groups as a posted identity carries them: beside the
 *  identity, unchanged. A Spec with none adds no member. */
export function specEntityGroups(spec: Pick<Spec, 'entity_groups'> | null | undefined): {
    entity_groups?: Record<string, EntityGroup>;
} {
    return spec?.entity_groups ? { entity_groups: spec.entity_groups } : {};
}

/** The entry the API put on `part`, null when it gave none. */
export function partEntry(part: HydratedPart | null | undefined): DatasetResubmitEntry | null {
    return part?.part?.entry ?? null;
}

/** The identity entry the API put on `part`, null when its entry is of
 *  another kind or it has none. */
export function partIdentityEntry(
    part: HydratedPart | null | undefined,
): DatasetIdentityEntry | null {
    const entry = partEntry(part);

    return entry?.entry_kind === 'identity' ? entry : null;
}

/** The override an edit of `part`'s identity posts: the part's own entry
 *  with `edit` applied to its identity, every other member as the API gave
 *  it. Null when the part has no identity entry, which offers no edit. */
export function identityEdit(
    part: HydratedPart | null | undefined,
    edit: (identity: BaseIdentity) => BaseIdentity,
): DatasetEntriesOverride | null {
    const entry = partIdentityEntry(part);

    if (!part || !entry) return null;
    return { index: part.index, entry: { ...entry, identity: edit(entry.identity) } };
}

/** The entry a pick of `spec` on a candidates part posts: the reading's
 *  ready entry as the API built it. Null when the part offers none. */
export function candidatePickEntry(
    part: HydratedPart,
    spec: Pick<Spec, 'spec_id'>,
): DatasetIdentityEntry | null {
    const known = knownPart(part.part);

    return known?.status === 'candidates' ? (known.reading_entries?.[spec.spec_id] ?? null) : null;
}

/** What a stored share part holds for its replay. `entry` is the part's own
 *  entry as the API gave it, absent from a share stored before shares kept
 *  it. */
export type SharedEntryRef = {
    variableText: string | null;
    identity: unknown;
    entityGroups: Record<string, EntityGroup> | null;
    operations: Operation[];
    assumptions: Assumption[] | null;
    entry?: DatasetIdentityEntry | null;
};

/** The `identity` entry a stored share part replays: its stored entry,
 *  which keeps the part's origin and its question's asked. A share stored
 *  before shares kept the entry posts the identity as stored, its groups
 *  beside it, the operations its question asked, and the assumptions its
 *  response gave, [] included; one with null assumptions posts none. */
export function sharedRefEntry(ref: SharedEntryRef): DatasetIdentityEntry {
    if (ref.entry) return ref.entry;

    return {
        entry_kind: 'identity',
        variable_text: ref.variableText ?? '',
        identity: ref.identity as BaseIdentity,
        ...specEntityGroups({ entity_groups: ref.entityGroups }),
        ...(ref.operations.length ? { operations: ref.operations } : {}),
        ...(ref.assumptions ? { assumptions: ref.assumptions } : {}),
    };
}

/** Apply one override over an already-built `entries` list (see
 *  `DatasetEntriesOverride`'s two forms). */
function applyOverride(
    entries: DatasetResubmitEntry[],
    parts: HydratedPart[],
    override: DatasetEntriesOverride,
): DatasetResubmitEntry[] {
    if ('index' in override) {
        return entries.map((entry, i) => (i === override.index ? override.entry : entry));
    }

    return entries.map((entry, i) => {
        if (entry.entry_kind !== 'identity') return entry;
        return { ...entry, identity: override.rewriteIdentity(entry.identity, parts[i]) };
    });
}

/** Whether the run's parts can post an edit: true when every part carries
 *  an entry, since the door takes every part's. The page renders its edit
 *  controls only while this holds, and `buildDatasetEntries` builds no
 *  list otherwise. */
export function editsPostable(parts: HydratedPart[]): boolean {
    return parts.map(partEntry).every(isEntry);
}

const isEntry = (entry: DatasetResubmitEntry | null): entry is DatasetResubmitEntry =>
    entry !== null;

/**
 * The `entries` list for a `dataset_resubmit` post: each part's own entry,
 * in part order, with `override` applied (see `DatasetEntriesOverride`;
 * pass an array to apply more than one, in order). Null when the parts
 * cannot post an edit (`editsPostable`).
 */
export function buildDatasetEntries(
    parts: HydratedPart[],
    override?: DatasetEntriesOverride | DatasetEntriesOverride[],
): DatasetResubmitEntry[] | null {
    const entries = parts.map(partEntry);

    // The check `editsPostable` makes, here narrowing the list.
    if (!entries.every(isEntry)) return null;

    const overrides = override ? (Array.isArray(override) ? override : [override]) : [];

    return overrides.reduce((acc, one) => applyOverride(acc, parts, one), entries);
}

/** `overrides` applied in order over `entries`, the API's own list for a
 *  source row (one per part, in part order). A dataset option's pick folds a
 *  still-unconfirmed edit onto it this way. */
export function foldDatasetEntries(
    entries: readonly DatasetResubmitEntry[],
    parts: HydratedPart[],
    overrides: readonly DatasetEntriesOverride[],
): DatasetResubmitEntry[] {
    return overrides.reduce<DatasetResubmitEntry[]>(
        (acc, one) => applyOverride(acc, parts, one),
        [...entries],
    );
}
