/**
 * The warnings of a version, an answer or a component: read from a body
 * (warningsOf) and worded for a reader (warningText).
 */

import { asRecord } from '../../asRecord.ts';
import { sourceDateText } from '../../sources/updateDates.ts';
import type { Warning } from './types.ts';

/** The codes of figures that count some amounts twice, or may. */
const OVERLAP_CODES: ReadonlySet<string> = new Set(['places_or_donors_overlap', 'amounts_overlap']);

/** Whether a warning's code says that a figure counts some amounts twice, or may. */
export const isOverlap = (code: string): boolean => OVERLAP_CODES.has(code);

/** The warnings `value` lists, whatever their codes. An entry with no code is left out, and so is a
 *  `detail` or `params` of another type than the contract's. */
export const warningsOf = (value: unknown): Warning[] =>
    (Array.isArray(value) ? value : []).flatMap((entry) => {
        const { code, severity, detail, params } = asRecord(entry) ?? {};
        const fields = asRecord(params);

        return typeof code === 'string' && code
            ? [
                  {
                      code,
                      severity: typeof severity === 'string' ? severity : 'warn',
                      ...(typeof detail === 'string' && detail.trim() ? { detail } : {}),
                      ...(fields ? { params: fields } : {}),
                  },
              ]
            : [];
    });

const isLabelled = (value: unknown): value is { id: string; label: string } =>
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { label?: unknown }).label === 'string';

/** The labels of a value that lists nodes, or of a warning's
 *  `params.members`. */
export const labelsOf = (value: unknown): string[] =>
    Array.isArray(value) ? value.filter(isLabelled).map((node) => node.label) : [];

/** What a warning with no detail says, by code (the contract's
 *  x-warning-codes). loose_match is the Closest match notice (looseMatch). */
const WARNING_TEXT: Record<string, string> = {
    not_refreshed: 'The source has not been refreshed recently; the figures may be out of date',
    binding_folded: 'This part asks for the same data as an earlier part and is answered with it',
    not_kept: 'The data shown here is not kept permanently.',
    members_left_out: 'Some members of the group are left out',
    group_total_differs: "The members' sum differs from the group's published total",
    unit_per_series: 'Each series is in its own unit',
    sums_components: 'The series adds its components together',
    splices_components: 'The series joins its components end to end',
    places_or_donors_overlap:
        'Some amounts may come into this figure twice: it could not be checked whether the places or donors in it overlap.',
};

/** What a `places_or_donors_overlap` warning says by the names in its
 *  `params`, or null where they name nothing. Its `detail` puts an id beside
 *  each name. A figure can add the two up, average them or take both away, and
 *  `params` does not say which, so each sentence holds for all. The API labels
 *  a node it has no name for by its id, which counts as no name here. */
const overlapText = (params: Record<string, unknown> | undefined): string | null => {
    const nodes = Array.isArray(params?.members) ? params.members.filter(isLabelled) : [];
    const shared = isLabelled(params?.shared) ? params.shared : null;
    const partly = params?.in_some_years_of;

    if (nodes.length === 0) return null;

    if ([...nodes, ...(shared ? [shared] : [])].some(({ id, label }) => label === id)) {
        return shared && partly === undefined
            ? 'Some amounts come into this figure more than once: the places or donors in it overlap.'
            : 'Some amounts may come into this figure twice: the places or donors in it may overlap.';
    }

    const [one, other] = nodes;

    if (!other) return `${one!.label} comes into this figure more than once.`;

    const both = `${one!.label} and ${other.label}`;

    if (!shared) {
        return `Some amounts may come into this figure twice: it could not be checked whether ${both} overlap.`;
    }

    const wholes = nodes.filter(({ id }) => id !== shared.id);

    if (partly !== undefined) {
        const whole = wholes.find(({ id }) => id === partly);

        return whole
            ? `${shared.label} may come into this figure twice: ${whole.label} may include it in some years.`
            : `${shared.label} may come into this figure twice.`;
    }

    return wholes.length === 1
        ? `${shared.label} comes into this figure twice: ${wholes[0]!.label} already includes it.`
        : `${shared.label} comes into this figure twice: ${both} both include it.`;
};

/** The first day on which data that the `not_kept` warnings of `warnings` are
 *  about goes, such as "22 January 2027". Null where none gives a date. */
export const keptUntil = (warnings: readonly Warning[]): string | null => {
    const [first] = warnings
        .flatMap(({ code, params }) => {
            const at = code === 'not_kept' ? params?.expires_at : null;

            return typeof at === 'string' && Number.isFinite(Date.parse(at)) ? [at] : [];
        })
        .toSorted((a, b) => Date.parse(a) - Date.parse(b));

    return first === undefined ? null : sourceDateText(first);
};

/** What a `not_kept` warning says: how long the version drawn is kept, where
 *  its `params` say. The component itself stays, so the sentence is about the
 *  data alone. */
const keepingText = (warning: Warning): string => {
    const day = keptUntil([warning]);

    return day ? `The data shown here is kept until ${day}.` : WARNING_TEXT.not_kept!;
};

/** A code the page has no text for, as words: `some_code` reads "Some code". */
const codeWords = (code: string): string => {
    const words = code.replaceAll('_', ' ');

    return words.charAt(0).toUpperCase() + words.slice(1);
};

/** The codes whose line is the page's own whatever their detail, since the
 *  detail can put an id beside a name, or leaves out the date. */
const OWN_TEXT: Partial<Record<string, (warning: Warning) => string>> = {
    places_or_donors_overlap: ({ params }) =>
        overlapText(params) ?? WARNING_TEXT.places_or_donors_overlap!,
    not_kept: keepingText,
};

/** A warning's line. A warning reads its detail as the API wrote it, which
 *  names the members it is about, whether or not the page knows its code; one
 *  with none reads the code's text (WARNING_TEXT), or the code in words, then
 *  the members its `params` name. The codes in OWN_TEXT read the page's own
 *  sentences. */
export const warningText = (warning: Warning): string => {
    const own = OWN_TEXT[warning.code];

    if (own) return own(warning);

    if (warning.detail) return warning.detail;

    const members = labelsOf(warning.params?.members);
    const text = WARNING_TEXT[warning.code] ?? codeWords(warning.code);

    return members.length > 0 ? `${text} (${members.join(', ')})` : text;
};

/** The sentence of each warning `value` lists, once each. */
export const warningSentences = (value: unknown): string[] => [
    ...new Set(warningsOf(value).map(warningText)),
];
