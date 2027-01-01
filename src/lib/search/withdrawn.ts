/**
 * Whether an answer's part shows data that was withdrawn. The part stays `definite`, so everything
 * that shows its figures or counts, or shares, downloads or hands it to Studio, must check here.
 * A part's warnings may name another dataset, such as a reading a candidates part offers, so a part
 * counts as withdrawn only by its own dataset.
 * The page draws a withdrawn part's sentence and coverage line as sent, and relies on the API to
 * leave out every count and year of the data.
 * No DOM or Node dependency, so `node --test` imports this module directly.
 */

import { asRecord } from '../asRecord.ts';

import { SPEC_SHAPE, VERSION_SHAPE } from './versionLink.ts';

/** The omission reason and warning code of withdrawn data, which the pinned wire type does not
 *  list. */
export const WITHDRAWN_CODE = 'observations_withdrawn';

export const WITHDRAWAL_CHECK_FAILED = 'withdrawal_check_failed';

export const WITHDRAWN_TEXT =
    'This data was withdrawn. It will show again when a corrected version is published.';

/** For a link, card or share of one fixed version. A corrected version is another one, so this one
 *  stays gone. */
export const THIS_VERSION_WITHDRAWN = 'This version of the data was withdrawn.';

/** The one code the site gives a refusal for withdrawn data. */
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

/** `/v2`'s code, then its data stores'. */
const WITHDRAWN_REFUSALS: ReadonlySet<unknown> = new Set([VERSION_WITHDRAWN, 'snapshot_revoked']);

/** Reads `code` and `cause`: a `/v2` problem's cause is a code, a store's is an object with one,
 *  and a card, its files and its shares answer `frame_unavailable` with cause `revoked`. */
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

/** Gives a refusal for withdrawn data the site's code and sentence and no retry, since the API's
 *  detail has internal ids and every new try is refused as well. Any other body is returned as it
 *  is. */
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

/** For a request that names a stored version. `version_replaced` then means that the version was
 *  withdrawn and has a successor, but a build answers the same code for data that lost a period. */
export const isWithdrawnVersion = (body: unknown): boolean =>
    isWithdrawnRefusal(body) || asRecord(body)?.['code'] === VERSION_REPLACED;

export const withdrawnLinkText = (version: string | null | undefined): string =>
    version ? THIS_VERSION_WITHDRAWN : WITHDRAWN_TEXT;

export const withdrawal = (text: string = WITHDRAWN_TEXT) =>
    Object.assign(new Error(text), { code: VERSION_WITHDRAWN, retryable: false });

export const isWithdrawal = (error: unknown): error is Error =>
    error instanceof Error && (error as { code?: unknown }).code === VERSION_WITHDRAWN;

type Entry = {
    status?: string;
    dataset?: { id: string } | null;
    warnings?: readonly { code?: string; dataset?: { id: string } | null }[] | null;
};

/** A warning that names no dataset counts as the entry's own. False for a part of any status but
 *  `definite`. */
export const isWithdrawn = ({ status, dataset, warnings }: Entry): boolean => {
    if (status !== undefined && status !== 'definite') return false;

    return (warnings ?? []).some(({ code, dataset: about }) => {
        return code === WITHDRAWN_CODE && (!about || !dataset || about.id === dataset.id);
    });
};
