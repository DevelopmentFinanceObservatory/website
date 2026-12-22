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
 * The page draws a withdrawn part's sentence and its coverage line as the API
 * sends them, and relies on the API to leave out every count and year of the
 * data. It draws none of the part's departures (departureParts).
 *
 * No DOM or Node dependency, so `node --test` imports it directly.
 */

import { hasDefiniteSpec, type DefiniteHydratedPart, type HydratedPart } from './types.ts';

/** The omission reason and warning code of withdrawn data. The pinned wire
 *  type leaves `reason` open and does not list it. */
export const WITHDRAWN_CODE = 'observations_withdrawn';

/** What stands where withdrawn data's figures would. */
export const WITHDRAWN_TEXT =
    'This data was withdrawn. It will show again when a corrected version is published.';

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

/** The definite parts whose data the page may count, share, download or hand
 *  to Studio. The preview table reads previewPart. */
export const servedParts = (parts: readonly HydratedPart[]): DefiniteHydratedPart[] =>
    parts.filter(hasDefiniteSpec).filter((part) => !isWithdrawnPart(part));

/** What the preview table reads of a part. A snapshot whose own version is
 *  served keeps its captured rows there after a later version was withdrawn,
 *  counted by themselves: the Spec's coverage and the withdrawal are about
 *  the latest version. Every other reader takes the part as withdrawn, since
 *  a share, a download and Studio all ask for the latest version. */
export const previewPart = (part: DefiniteHydratedPart) => {
    const { index, variableText, captured, hydratedSpec: spec } = part;
    const warnings = part.part?.warnings;

    return captured !== undefined && isWithdrawnPart(part)
        ? {
              index,
              variableText,
              spec: { ...spec, observations: captured, coverage: undefined },
              warnings: warnings?.filter(({ code }) => code !== WITHDRAWN_CODE),
          }
        : { index, variableText, spec, warnings };
};
