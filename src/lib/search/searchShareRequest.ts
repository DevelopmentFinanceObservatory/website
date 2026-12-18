/* eslint-disable @typescript-eslint/no-explicit-any -- request bodies are validated field by field below */
import { asRecord } from '../asRecord.ts';
import {
    type Assumption,
    type AssumptionKind,
    type DatasetIdentityEntry,
    type DefiniteHydratedPart,
    type EntityGroup,
    type EntityRoleKey,
    hasKey,
    knownPart,
    type Operation,
    type ResolveResponse,
} from './types.ts';

/**
 * The shape and limits of a search share request, checked before any
 * platform call. Like `snapshot.ts`, this module has no database or
 * path-alias dependency, so `node --test` imports it directly.
 */

export type SearchShareMode = 'live' | 'snapshot';

const MODES: SearchShareMode[] = ['live', 'snapshot'];

/** One definite part of the result being shared, as the page holds it. */
export type SearchSharePart = {
    partIndex: number;
    variableText: string | null;
    specId: string;
    identity: unknown;
    // The Spec's named groups, keyed by role key, which the replay posts
    // beside the identity. Null when no role was asked for as a group.
    entityGroups?: Record<string, EntityGroup> | null;
    // What the question asked of the part beyond its data. The replay
    // carries them back.
    operations: Operation[];
    // The values the answer filled that the question did not ask for, as
    // the response gave them, [] included. The replay echoes them, so a
    // shared answer states the same defaults. Null when the response gave
    // none.
    assumptions?: Assumption[] | null;
    // The canonical definition from the resolve response, which register
    // and mint take. Not stored, since the identity is enough to replay.
    definition: unknown;
    // The part's own entry as the API gave it (`Part.entry`), which the
    // replay posts so the shared answer keeps its origin and its question's
    // exclusions. Null when the part has no identity entry.
    entry?: DatasetIdentityEntry | null;
};

const SPEC_SHAPE = /^spec_[a-z0-9]+$/;

const ENTITY_ROLE_KEYS: string[] = [
    'observationAbout',
    'origin',
    'destination',
] satisfies EntityRoleKey[];

// Search's own bounds on an `EntityGroup`: a label of 1 to 120 code points,
// and a ref, an entity type and a total of at most 1024 characters each.
const GROUP_LABEL_MAX_LENGTH = 120;
const GROUP_IDENTIFIER_MAX_LENGTH = 1024;

const isGroupIdentifier = (value: unknown): boolean =>
    value == null || (typeof value === 'string' && value.length <= GROUP_IDENTIFIER_MAX_LENGTH);

const isEntityGroup = (value: any): value is EntityGroup =>
    asRecord(value) !== undefined &&
    Object.keys(value).every(
        (member) =>
            member === 'ref' ||
            member === 'label' ||
            member === 'entity_type' ||
            member === 'total',
    ) &&
    typeof value.label === 'string' &&
    value.label.length > 0 &&
    // A label within the bound spans at most two UTF-16 units per code point.
    value.label.length <= GROUP_LABEL_MAX_LENGTH * 2 &&
    [...value.label].length <= GROUP_LABEL_MAX_LENGTH &&
    isGroupIdentifier(value.ref) &&
    isGroupIdentifier(value.entity_type) &&
    isGroupIdentifier(value.total);

/** A part's groups as Search takes them beside an identity: one group per
 *  role key at most, each holding a label and an optional ref, entity type
 *  and total only. */
const isEntityGroups = (value: any): value is Record<string, EntityGroup> =>
    asRecord(value) !== undefined &&
    Object.entries(value).every(
        ([role, group]) => ENTITY_ROLE_KEYS.includes(role) && isEntityGroup(group),
    );

// Keyed by every kind the wire names, so a kind Search adds fails the type
// check until this list takes it.
const ASSUMPTION_KINDS: Record<AssumptionKind, true> = {
    name_corrected: true,
    declared_default: true,
    open_role: true,
    place_scope: true,
};

// Search's own bounds on an echoed `Assumption`: a text, and an `asked`, of
// 1 to 200 code points, at most one ref of at most 1024 characters, a binding
// ref of at most 1036 characters, and at most 67 items in a part's list. A
// share storing one past them cannot open.
const ASSUMPTION_TEXT_MAX_LENGTH = 200;
const ASSUMPTION_MAX_REFS = 1;
const ASSUMPTION_REF_MAX_LENGTH = 1024;
const ASSUMPTION_BINDING_REF_MAX_LENGTH = 1036;
const ASSUMPTIONS_MAX = 67;

// Words within the bound span at most two UTF-16 units per code point.
const isAssumptionWords = (value: unknown): boolean =>
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= ASSUMPTION_TEXT_MAX_LENGTH * 2 &&
    [...value].length <= ASSUMPTION_TEXT_MAX_LENGTH;

const isAssumption = (value: any): value is Assumption =>
    asRecord(value) !== undefined &&
    Object.keys(value).every((member) =>
        ['kind', 'binding_ref', 'refs', 'text', 'asked'].includes(member),
    ) &&
    typeof value.kind === 'string' &&
    hasKey(ASSUMPTION_KINDS, value.kind) &&
    typeof value.binding_ref === 'string' &&
    value.binding_ref.length <= ASSUMPTION_BINDING_REF_MAX_LENGTH &&
    // `refs` is optional on the wire, so an item may leave it out.
    (value.refs === undefined ||
        (Array.isArray(value.refs) &&
            value.refs.length <= ASSUMPTION_MAX_REFS &&
            value.refs.every(
                (ref: unknown) =>
                    typeof ref === 'string' && ref.length <= ASSUMPTION_REF_MAX_LENGTH,
            ))) &&
    isAssumptionWords(value.text) &&
    // `asked` is set on a corrected name only, and absent or null on the rest.
    (value.asked == null || isAssumptionWords(value.asked));

/** A part's echoed list as Search takes it: within the item cap, every item
 *  an `Assumption` within its bounds. */
export const isAssumptions = (value: any): value is Assumption[] =>
    Array.isArray(value) && value.length <= ASSUMPTIONS_MAX && value.every(isAssumption);

// An identity as a share stores it: an object. Search refuses an identity
// that holds its groups, so a share storing one cannot open.
const isShareIdentity = (value: any): boolean =>
    !!value &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    !Object.hasOwn(value, 'entity_groups');

/** A part's entry as a share stores it: an identity entry whose identity,
 *  groups and assumptions pass the checks a part's own do. Search checks the
 *  rest when the share replays. */
const isShareEntry = (value: any): value is DatasetIdentityEntry =>
    asRecord(value) !== undefined &&
    value.entry_kind === 'identity' &&
    typeof value.variable_text === 'string' &&
    isShareIdentity(value.identity) &&
    (value.entity_groups == null || isEntityGroups(value.entity_groups)) &&
    (value.assumptions == null || isAssumptions(value.assumptions));

export const isSearchSharePart = (value: any): value is SearchSharePart =>
    !!value &&
    typeof value === 'object' &&
    Number.isInteger(value.partIndex) &&
    typeof value.specId === 'string' &&
    SPEC_SHAPE.test(value.specId) &&
    isShareIdentity(value.identity) &&
    (value.entityGroups == null || isEntityGroups(value.entityGroups)) &&
    Array.isArray(value.operations) &&
    (value.assumptions == null || isAssumptions(value.assumptions)) &&
    (value.entry == null || isShareEntry(value.entry)) &&
    !!value.definition &&
    typeof value.definition === 'object';

/** The share part a definite part on screen posts: its Spec's identity, with
 *  the Spec's groups beside it, the part's operations and assumptions, and
 *  its own identity entry. */
export const searchSharePart = (
    part: Pick<DefiniteHydratedPart, 'index' | 'variableText' | 'part' | 'hydratedSpec'>,
): Required<SearchSharePart> => {
    const spec = part.hydratedSpec;
    const entry = part.part?.entry;

    return {
        partIndex: part.index,
        variableText: part.variableText,
        specId: spec.spec_id,
        identity: spec.identity,
        entityGroups: spec.entity_groups ?? null,
        operations: part.part?.operations ?? [],
        assumptions: knownPart(part.part)?.assumptions ?? null,
        definition: spec.definition,
        entry: entry?.entry_kind === 'identity' ? entry : null,
    };
};

/** The share parts of a resolve response's definite parts, each as the v1
 *  page posts it (searchSharePart). Any other part, and any other answer,
 *  holds none. */
export const resolutionShareParts = (response: ResolveResponse): Required<SearchSharePart>[] =>
    'parts' in response
        ? response.parts.flatMap((part, index) => {
              const known = knownPart(part);

              return known?.status === 'definite'
                  ? [
                        searchSharePart({
                            index,
                            variableText: known.variable_text ?? null,
                            part,
                            hydratedSpec: known.spec,
                        }),
                    ]
                  : [];
          })
        : [];

/**
 * The most parts one search share holds. Matches Search's `SEARCH_MAX_PARTS`,
 * the most parts a result carries, so a larger request cannot have come from
 * the page.
 */
export const SEARCH_SHARE_MAX_PARTS = 6;

export type SearchShareRequest = {
    mode: SearchShareMode;
    query: string;
    parts: SearchSharePart[];
};

/** The request a body describes, or null when the share route should answer 400. */
export const readSearchShareRequest = (body: any): SearchShareRequest | null => {
    const parts = Array.isArray(body?.parts) ? body.parts : [];
    const query = typeof body?.query === 'string' ? body.query.trim().slice(0, 500) : '';

    if (
        !MODES.includes(body?.mode) ||
        !query ||
        parts.length === 0 ||
        parts.length > SEARCH_SHARE_MAX_PARTS ||
        !parts.every(isSearchSharePart)
    ) {
        return null;
    }

    return { mode: body.mode, query, parts };
};
