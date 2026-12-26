/**
 * Whether an answer's part shows data that was withdrawn. The part stays
 * `definite`, so every place that shows a figure or a count of a part, and
 * every control that shares, downloads or hands it to Studio, reads the parts
 * through here.
 *
 * Both answer shapes name the withdrawal with one code: `/api` as the reason
 * its observations are omitted and as a warning, `/v2` as a warning on the
 * part. A part's warnings may name another dataset, such as a reading a
 * candidates part offers, so a part counts as withdrawn only by its own
 * dataset, and each reading's card says so for itself.
 *
 * The page draws a withdrawn part's sentence and its coverage line as the API
 * sends them, and relies on the API to leave out every count and year of the
 * data. It draws none of the part's departures (departureParts).
 *
 * A request for withdrawn data is refused, and `namedWithdrawal` gives every
 * such refusal one code and one sentence where its body is read.
 *
 * No DOM or Node dependency, so `node --test` imports it directly.
 */

import { asRecord } from '../asRecord.ts';

import { hasDefiniteSpec, type DefiniteHydratedPart, type HydratedPart } from './types.ts';
import { SPEC_SHAPE, VERSION_SHAPE } from './versionLink.ts';

/** The omission reason and warning code of withdrawn data. The pinned wire
 *  type leaves `reason` open and does not list it. */
export const WITHDRAWN_CODE = 'observations_withdrawn';

/** The omission reason and warning code of data whose figures the API leaves
 *  out because it could not check whether they were withdrawn. */
export const WITHDRAWAL_CHECK_FAILED = 'withdrawal_check_failed';

/** What stands where the figures of such data would. */
export const UNCHECKED_TEXT =
    'We could not check whether this data has been withdrawn, so its figures are left out. Try again in a minute.';

/** What stands where withdrawn data's figures would. */
export const WITHDRAWN_TEXT =
    'This data was withdrawn. It will show again when a corrected version is published.';

/** What a link, a card or a share of one fixed version says once that
 *  version's data was withdrawn. A corrected version is another one, so this
 *  one stays gone. */
export const THIS_VERSION_WITHDRAWN = 'This version of the data was withdrawn.';

/** The one code a refusal for withdrawn data carries here (namedWithdrawal). */
export const VERSION_WITHDRAWN = 'version_withdrawn';

export const VERSION_REPLACED = 'version_replaced';
export const THIS_VERSION_REPLACED = 'This version of the data was replaced.';

type SuccessorRead = { method: 'GET'; href: string };
export type VersionReplacement = { code: typeof VERSION_REPLACED; next?: SuccessorRead[] };

const SUCCESSOR_PATH = /^\/v2\/datasets\/([^/\s]+)\/versions\/([^/\s]+)$/;

/** A successor must be a same-site GET of a canonical dataset and exact version. */
export const versionSuccessors = (
    next: unknown,
): (SuccessorRead & { dataset: string; version: string })[] =>
    Array.isArray(next)
        ? next.flatMap((entry) => {
              const { method, href } = asRecord(entry) ?? {};
              if (method !== 'GET' || typeof href !== 'string') return [];

              const [matched, dataset, version] = SUCCESSOR_PATH.exec(href) ?? [];
              return matched === href &&
                  dataset &&
                  version &&
                  SPEC_SHAPE.test(dataset) &&
                  VERSION_SHAPE.test(version)
                  ? [{ method, href, dataset, version }]
                  : [];
          })
        : [];

/** A replaced fixed version can name an exact successor, which the reader can open separately. */
export const versionReplacement = (body: unknown): VersionReplacement | null => {
    const problem = asRecord(body);
    if (problem?.code !== VERSION_REPLACED) return null;

    const next = versionSuccessors(problem.next).map(({ method, href }) => ({ method, href }));

    return { code: VERSION_REPLACED, ...(next.length > 0 && { next }) };
};

/** Every code the API refuses withdrawn data with: `/v2`'s, then `/api`'s. */
const WITHDRAWN_REFUSALS: ReadonlySet<unknown> = new Set([VERSION_WITHDRAWN, 'snapshot_revoked']);

/** Whether a refusal's problem body says the data was withdrawn, by its `code`
 *  or its `cause`: a failed `/api` job answers `operation_failed` with the
 *  build's own code in `cause.code`, a `/v2` problem's cause is a code, and
 *  `/api/presentation` (cards, their files and shares) answers
 *  `frame_unavailable` with cause `revoked`. */
export const isWithdrawnRefusal = (body: unknown): boolean => {
    const problem = asRecord(body);
    const code = problem?.['code'];
    const cause = asRecord(problem?.['cause'])?.['code'] ?? problem?.['cause'];

    return (
        WITHDRAWN_REFUSALS.has(code) ||
        WITHDRAWN_REFUSALS.has(cause) ||
        (code === 'frame_unavailable' && cause === 'revoked')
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

/** isWithdrawnRefusal for a refused `response`, whose body it reads. */
export const isWithdrawnReply = async (response: Response): Promise<boolean> =>
    isWithdrawnRefusal(await response.json().catch(() => null));

/** isWithdrawnRefusal for a request that names a stored version, which
 *  `version_replaced` refuses too: that version was withdrawn and has a
 *  successor. A build answers the same code for data that lost a period. */
export const isWithdrawnVersion = (body: unknown): boolean =>
    isWithdrawnRefusal(body) || asRecord(body)?.['code'] === VERSION_REPLACED;

/** What a link to withdrawn data says, by the version it names, if any. */
export const withdrawnLinkText = (version: string | null | undefined): string =>
    version ? THIS_VERSION_WITHDRAWN : WITHDRAWN_TEXT;

/** The error a refusal for withdrawn data is thrown as: VERSION_WITHDRAWN as
 *  its `code`, and as its message the sentence the reader sees. */
export const withdrawal = (text: string = WITHDRAWN_TEXT) =>
    Object.assign(new Error(text), { code: VERSION_WITHDRAWN, retryable: false });

/** Whether `error` was thrown for withdrawn data (`withdrawal`, or an API
 *  client's error made from a body `namedWithdrawal` read). */
export const isWithdrawal = (error: unknown): error is Error =>
    error instanceof Error && (error as { code?: unknown }).code === VERSION_WITHDRAWN;

type Observations = { omitted?: { reason?: string } | null } | null | undefined;

/** What isWithdrawn and isUnchecked read: a part, or one reading a candidates
 *  part offers, which has no status. */
type Entry = {
    status?: string;
    dataset?: { id: string } | null;
    warnings?:
        | readonly { code?: string; spec_id?: string | null; dataset?: { id: string } | null }[]
        | null;
    spec?: { spec_id?: string; observations?: Observations } | null;
};

/** Whether `observations` are left out because the data was withdrawn. */
export const observationsWithdrawn = (observations: Observations): boolean =>
    observations?.omitted?.reason === WITHDRAWN_CODE;

/** Whether the figures of an entry are left out for `code`: its Spec says so,
 *  or a warning about its dataset does (`spec_id` on `/api`, `dataset` on
 *  `/v2`). A warning that names no dataset counts as its own. False for a part
 *  of any status but `definite`. */
const leftOutFor =
    (code: string) =>
    ({ status, dataset, warnings, spec }: Entry): boolean => {
        if (status !== undefined && status !== 'definite') return false;

        const own = dataset?.id ?? spec?.spec_id;

        return (
            spec?.observations?.omitted?.reason === code ||
            (warnings ?? []).some((warning) => {
                const about = warning.dataset?.id ?? warning.spec_id;

                return warning.code === code && (!about || !own || about === own);
            })
        );
    };

/** Whether the data of a definite part, or of one reading, was withdrawn. */
export const isWithdrawn = leftOutFor(WITHDRAWN_CODE);

/** Whether its figures are left out because the API could not check that. */
export const isUnchecked = leftOutFor(WITHDRAWAL_CHECK_FAILED);

/** isWithdrawn for a part as the v1 page holds it. */
export const isWithdrawnPart = ({
    part,
    hydratedSpec,
}: Pick<HydratedPart, 'part' | 'hydratedSpec'>): boolean =>
    isWithdrawn({ status: part?.status, warnings: part?.warnings, spec: hydratedSpec });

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
