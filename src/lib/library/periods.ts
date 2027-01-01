/**
 * Whether a live artifact's data cards draw fixed periods. A card pinned to 2023 shows 2023 after
 * every refresh, so a sentence naming 2023 stays true. No database or path-alias dependency, so
 * `node --test` imports it.
 */

import type { CardRef } from '../chat/widgets.ts';
import { type LiveBackend, readPeriodMode } from '../studio/liveBackend.ts';

/** Runs beside the check's requests, inside `CHECK_DEADLINE_MS`. */
export const PERIOD_DEADLINE_MS = 3_000;

/** Null for a card with no stored revision. */
export type CardRefs = readonly (CardRef | null)[];

/**
 * When neither `fixed` nor `rolling`, the reason no mode is known, which the check logs as the
 * `cause` of `library_period_mode_unknown`. `mode_missing` and `mode_unknown` are for a read whose
 * `period_mode` is absent or names neither value.
 */
export type PeriodsFound =
    'fixed' | 'rolling' | 'no_cards' | 'no_revision' | 'mode_missing' | 'mode_unknown';

/** A failed read rejects, which the check counts as rolling. */
export const allPeriodsFixed = async (
    backend: LiveBackend,
    refs: CardRefs,
): Promise<PeriodsFound> => {
    const known = refs.filter((ref): ref is CardRef => ref !== null);

    if (refs.length === 0) {
        return 'no_cards';
    }

    if (known.length < refs.length) {
        return 'no_revision';
    }

    const modes = await Promise.all(known.map((ref) => readPeriodMode(backend, ref)));

    if (modes.includes('rolling')) {
        return 'rolling';
    }

    if (modes.includes('missing')) {
        return 'mode_missing';
    }

    return modes.includes('unknown') ? 'mode_unknown' : 'fixed';
};
