/**
 * What Refine offers: the bindings of the answer's definite parts that no
 * visible token states (SentenceToken.states), each with something to pick:
 * slots, open roles, and the measurement method, a facet axis no slot
 * carries. A binding a token states is edited from that token alone. Pure;
 * no React.
 */

import { axisTokenIndex, statingTokenIndex } from './departures.ts';
import { keyRef } from './searchClient.ts';
import { sourceMenuHasChoice, type SourceRow } from './sources.ts';
import type { PartSpec, RoleAxis, SentenceToken, Slot } from './types';
import {
    methodPicker,
    openEntityEntry,
    optionLabel,
    roleRef,
    slotOffersChoice,
    slotOptionsEntry,
    sourceSlotOptions,
    type EntityOptionsBySpec,
    type EntityOptionsEntry,
    type MethodPicker,
    type SlotOptionsEntry,
} from './view.ts';

/** A definite part as Refine reads it. */
export type RefinePart = {
    index: number;
    variableText: string | null;
    spec: PartSpec;
    /** The part's source rows (`partSourceRows`): the datasets that answer the question. */
    sourceRows?: readonly SourceRow[];
    /** A post is in flight (`postInFlight`), so a `sources` row's pick waits. */
    postInFlight?: boolean;
};

/** One Refine entry. `key` names it (`refineKey`), so a departure's action
 *  can open Refine at it. A bound slot or facet axis carries its `current`
 *  value; an unbound one carries null. */
export type RefineItem =
    | {
          kind: 'slot';
          key: string;
          part: RefinePart;
          slot: Slot;
          slotIndex: number;
          entry: SlotOptionsEntry;
          current: string | null;
      }
    | { kind: 'entity'; key: string; part: RefinePart; role: RoleAxis; entry: EntityOptionsEntry }
    | { kind: 'dataset'; key: string; part: RefinePart; rows: readonly SourceRow[] }
    | {
          kind: 'facet';
          key: string;
          part: RefinePart;
          axis: 'measurementMethod';
          picker: MethodPicker;
          current: string | null;
      };

/** The binding ref the byline's method token states while the identity
 *  binds the measurement method. */
export const METHOD_REF = 'method:';

/** The binding ref of a part's other-dataset entry. No slot carries it; the source token's
 *  menu lists the same options when the sentence shows a source token. */
export const DATASET_REF = 'dataset:';

/** The key of part `partIndex`'s Refine entry for binding `ref`
 *  (`how:crsTypeOfFlow`, `origin:`). */
export const refineKey = (partIndex: number, ref: string): string => `${partIndex}:${ref}`;

const EMPTY: SlotOptionsEntry = { options: [], truncated: false };

// A bound slot's value as the reader names it: one label, or a set's
// labels joined.
const boundText = (binding: Slot['binding']): string | null => {
    if (binding?.kind === 'value') return optionLabel({ value: binding.value });
    if (binding?.kind === 'set') {
        return (binding.values ?? []).map((value) => optionLabel({ value })).join(', ');
    }

    return null;
};

/**
 * Refine's entries over `parts`, in part order: each part's slots in slot
 * order, then its open roles. A slot is listed when no visible token of
 * `plan` (the envelope's composed plan) states its ref and its menu offers
 * something other than its current value; an open role when no token
 * states it and it has options; the measurement method, last, when no token
 * states "method:" and `methodPicker` offers a choice. The source slot reads
 * facet options.
 */
export function refineItems({
    parts,
    plan,
    partCount,
    optionsBySpec,
    entityOptionsBySpec,
}: {
    parts: readonly RefinePart[];
    plan: readonly SentenceToken[] | null | undefined;
    /** the response's part count, which routes the plan's tokens
     *  (tokenPart) */
    partCount: number;
    optionsBySpec: Record<string, Record<string, SlotOptionsEntry>>;
    entityOptionsBySpec: EntityOptionsBySpec;
}): RefineItem[] {
    return parts.flatMap((part) => {
        const { spec } = part;
        const stated = (ref: string) => statingTokenIndex(plan, partCount, part.index, ref) !== -1;

        const slots = (spec.slots ?? []).flatMap((slot, slotIndex): RefineItem[] => {
            const ref = keyRef(slot.key);
            const entry: SlotOptionsEntry =
                slot.key?.axis === 'source'
                    ? { options: sourceSlotOptions(spec), truncated: false }
                    : slot.key?.property
                      ? slotOptionsEntry(optionsBySpec, spec.spec_id, ref)
                      : EMPTY;

            if (stated(ref) || !slotOffersChoice(slot, entry, spec)) return [];

            return [
                {
                    kind: 'slot',
                    key: refineKey(part.index, ref),
                    part,
                    slot,
                    slotIndex,
                    entry,
                    current: boundText(slot.binding),
                },
            ];
        });

        const roles = (['origin', 'destination'] as const).flatMap((role): RefineItem[] => {
            const ref = roleRef(role);
            const entry = openEntityEntry(spec, entityOptionsBySpec, role);

            return entry && !stated(ref) && (entry.options.length > 0 || entry.truncated)
                ? [{ kind: 'entity', key: refineKey(part.index, ref), part, role, entry }]
                : [];
        });

        const picker = stated(METHOD_REF) ? null : methodPicker(spec);
        const method: RefineItem[] = picker
            ? [
                  {
                      kind: 'facet',
                      key: refineKey(part.index, METHOD_REF),
                      part,
                      axis: 'measurementMethod',
                      picker,
                      // "Any method" is checked exactly while the axis is
                      // unbound.
                      current: picker.choices[0]?.checked ? null : picker.label,
                  },
              ]
            : [];

        // A visible source token's menu lists the rows, its part's own or
        // the shared one's, whether or not the part binds a source slot.
        const sourceRows = part.sourceRows ?? [];
        const sourceShown = axisTokenIndex(plan, partCount, part.index, 'source') !== -1;
        const datasets: RefineItem[] =
            sourceMenuHasChoice(0, sourceRows) && !sourceShown
                ? [
                      {
                          kind: 'dataset',
                          key: refineKey(part.index, DATASET_REF),
                          part,
                          rows: sourceRows,
                      },
                  ]
                : [];

        return [...slots, ...datasets, ...roles, ...method];
    });
}

/** The dimension a Refine entry narrows, as the reader names it
 *  ("sector", "provider"). */
export const refineItemName = (item: RefineItem): string => {
    if (item.kind === 'entity') return item.role === 'origin' ? 'provider' : 'recipient';
    if (item.kind === 'facet') return 'measurement method';
    if (item.kind === 'dataset') return 'dataset';

    return item.slot.key?.label ?? 'value';
};

/** The token menus a heading draws, by plan index, each with the refs it
 *  offers a choice for. */
export type MenuChanges = ReadonlyMap<number, ReadonlySet<string>>;

/** True when two MenuChanges hold the same refs at the same indices. */
export const sameMenuChanges = (a: MenuChanges, b: MenuChanges): boolean =>
    a.size === b.size &&
    [...a].every(
        ([index, refs]) =>
            b.get(index)?.size === refs.size && [...refs].every((ref) => b.get(index)?.has(ref)),
    );

/** Where a binding is changed: the menu of the token at plan `index`, or
 *  Refine at entry `key`. */
export type ChangeTarget = { kind: 'token'; index: number } | { kind: 'refine'; key: string };

/** Where binding `bindingRef` of part `partIndex` is changed: the menu of
 *  the visible token that states it (statingTokenIndex) when that menu
 *  offers a choice for it, else Refine at the entry that lists it. Null
 *  when neither offers another value. A departure's action and a fact's
 *  Change in "About this answer" both route through this rule. */
export function changeTarget({
    plan,
    partCount,
    partIndex,
    bindingRef,
    menuChanges,
    refineKeys,
}: {
    plan: readonly SentenceToken[] | null | undefined;
    partCount: number;
    partIndex: number;
    bindingRef: string;
    menuChanges: MenuChanges;
    refineKeys: ReadonlySet<string>;
}): ChangeTarget | null {
    const index = statingTokenIndex(plan, partCount, partIndex, bindingRef);

    if (index !== -1) {
        return menuChanges.get(index)?.has(bindingRef) ? { kind: 'token', index } : null;
    }

    const key = refineKey(partIndex, bindingRef);

    return refineKeys.has(key) ? { kind: 'refine', key } : null;
}
