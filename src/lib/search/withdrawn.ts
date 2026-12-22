/**
 * Whether an answer's part shows data that was withdrawn. The part stays
 * `definite`, so every place that shows a figure or a count of a part, and
 * every control that shares, downloads or hands it to Studio, reads the parts
 * through here.
 *
 * Both answer shapes name the withdrawal with one code: `/api` as the reason
 * its observations are omitted and as a warning, `/v2` as a warning on the
 * part.
 *
 * No DOM or Node dependency, so `node --test` imports it directly.
 */

import { hasDefiniteSpec, type DefiniteHydratedPart, type HydratedPart } from './types.ts';

/** The omission reason and warning code of withdrawn data. The pinned wire
 *  type leaves `reason` open and does not list it. */
export const WITHDRAWN_CODE = 'observations_withdrawn';

type Observations = { omitted?: { reason?: string } | null } | null | undefined;

/** Whether `observations` are left out because the data was withdrawn. */
export const observationsWithdrawn = (observations: Observations): boolean =>
    observations?.omitted?.reason === WITHDRAWN_CODE;

/** Whether a part's data was withdrawn, by its warnings or its Spec. */
export const isWithdrawn = ({
    warnings,
    spec,
}: {
    warnings?: readonly { code?: string }[] | null;
    spec?: { observations?: Observations } | null;
}): boolean =>
    observationsWithdrawn(spec?.observations) ||
    (warnings ?? []).some((warning) => warning.code === WITHDRAWN_CODE);

/** isWithdrawn for a part as the v1 page holds it. */
export const isWithdrawnPart = ({
    part,
    hydratedSpec,
}: Pick<HydratedPart, 'part' | 'hydratedSpec'>): boolean =>
    isWithdrawn({ warnings: part?.warnings, spec: hydratedSpec });

/** The definite parts whose data the page may show, share, download or hand
 *  to Studio. */
export const servedParts = (parts: readonly HydratedPart[]): DefiniteHydratedPart[] =>
    parts.filter(hasDefiniteSpec).filter((part) => !isWithdrawnPart(part));
