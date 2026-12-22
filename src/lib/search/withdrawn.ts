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
 * data, in those and in the part's departures.
 *
 * A request for withdrawn data is refused, and `namedWithdrawal` gives every
 * such refusal one code and one sentence where its body is read.
 *
 * No DOM or Node dependency, so `node --test` imports it directly.
 */

import { asRecord } from '../asRecord.ts';

import { hasDefiniteSpec, type DefiniteHydratedPart, type HydratedPart } from './types.ts';

/** The omission reason and warning code of withdrawn data. The pinned wire
 *  type leaves `reason` open and does not list it. */
export const WITHDRAWN_CODE = 'observations_withdrawn';

/** What stands where withdrawn data's figures would. */
export const WITHDRAWN_TEXT =
    'This data was withdrawn. It will show again when a corrected version is published.';

/** The one code a refusal for withdrawn data carries here (namedWithdrawal). */
export const VERSION_WITHDRAWN = 'version_withdrawn';

/** Every code the API refuses withdrawn data with: `/v2`'s, then `/api`'s. */
const WITHDRAWN_REFUSALS: ReadonlySet<unknown> = new Set([VERSION_WITHDRAWN, 'snapshot_revoked']);

/** Whether a refusal's problem body says the data was withdrawn, by its `code`
 *  or its `cause`: a failed `/api` job answers `operation_failed` with the
 *  build's own code in `cause.code`, and a `/v2` problem's cause is a code. */
export const isWithdrawnRefusal = (body: unknown): boolean => {
    const problem = asRecord(body);
    const cause = problem?.['cause'];

    return (
        WITHDRAWN_REFUSALS.has(problem?.['code']) ||
        WITHDRAWN_REFUSALS.has(asRecord(cause)?.['code'] ?? cause)
    );
};

/** A refusal's `body` as the site reads it. One for withdrawn data takes
 *  VERSION_WITHDRAWN, WITHDRAWN_TEXT and no retry in place of its own, since
 *  the API's detail holds internal ids and every new try is refused as well.
 *  Any other body is returned as it is. */
export const namedWithdrawal = <TBody>(body: TBody): TBody =>
    isWithdrawnRefusal(body)
        ? {
              ...body,
              code: VERSION_WITHDRAWN,
              detail: WITHDRAWN_TEXT,
              action: 'stop',
              retryable: false,
          }
        : body;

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

/** `part` without its warning that the data was withdrawn. A snapshot's part
 *  shows its own pinned version, and the warning is about the latest one. */
export const withoutWithdrawal = <TPart extends { warnings?: { code?: string }[] | null }>(
    part: TPart,
): TPart =>
    part.warnings?.some(({ code }) => code === WITHDRAWN_CODE)
        ? { ...part, warnings: part.warnings.filter(({ code }) => code !== WITHDRAWN_CODE) }
        : part;

/** The definite parts whose data the page may show, share, download or hand
 *  to Studio. */
export const servedParts = (parts: readonly HydratedPart[]): DefiniteHydratedPart[] =>
    parts.filter(hasDefiniteSpec).filter((part) => !isWithdrawnPart(part));
