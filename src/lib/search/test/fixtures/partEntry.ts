/**
 * The entry the API puts on a definite recorded part (`Part.entry`). The recorded fixtures predate
 * the field, so a test that posts a part's own entry attaches this one: an identity entry of a
 * definite part's identity, its Spec's groups and its operations, or a placeholder of a no_data
 * part's reason.
 */

import {
    type DatasetIdentityEntry,
    type DatasetPlaceholderEntry,
    knownPart,
    type Part,
} from '../../types.ts';

/** `part`'s own identity entry; null for a part that is not definite. */
export function ownEntry(part: Part): DatasetIdentityEntry | null {
    const known = knownPart(part);

    if (known?.status !== 'definite' || !('identity' in known.spec) || !known.spec.identity) {
        return null;
    }

    return {
        entry_kind: 'identity',
        variable_text: part.variable_text ?? '',
        identity: known.spec.identity,
        ...(known.spec.entity_groups ? { entity_groups: known.spec.entity_groups } : {}),
        ...(part.operations.length ? { operations: part.operations } : {}),
    };
}

/** `part` carrying its own entry: an identity entry where it is definite, a placeholder where it
 *  is no_data. */
export function withOwnEntry(part: Part): Part {
    const known = knownPart(part);
    const placeholder: DatasetPlaceholderEntry | null =
        known?.status === 'no_data'
            ? {
                  entry_kind: 'placeholder',
                  variable_text: part.variable_text ?? '',
                  status: 'no_data',
                  reason: known.no_data.reason,
              }
            : null;
    const entry = ownEntry(part) ?? placeholder;

    return entry ? ({ ...part, entry } as Part) : part;
}
