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

const isLabelled = (value: unknown): value is { label: string } =>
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
    members_left_out: 'Some members of the group are left out',
    group_total_differs: "The members' sum differs from the group's published total",
    unit_per_series: 'Each series is in its own unit',
    sums_components: 'The series adds its components together',
    splices_components: 'The series joins its components end to end',
    members_absent_from_graph: 'Some of the series asked for are not in the data',
    saved_edit_stale: 'A saved edit no longer matches this answer',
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

/** A code the page has no text for, as words: `some_code` reads "Some code". */
const codeWords = (code: string): string => {
    const words = code.replaceAll('_', ' ');

    return words.charAt(0).toUpperCase() + words.slice(1);
};

/** A graph id in a sentence: a path such as `dc/base/X`, or a long id of joined
 *  words. */
const GRAPH_ID = /\b(dc|provenance|country|dfo)\/\w|\b(?=\w*_)\w{32,}/;

/** A warning's line: its detail as the API wrote it, without a closing list of
 *  graph ids. One with no detail, or with an id elsewhere in it, reads the
 *  code's text (WARNING_TEXT), or the code in words, then the members its
 *  `params` name. */
export const warningText = (warning: Warning): string => {
    const detail = warning.detail?.replace(/: [^:]*$/, (list) =>
        GRAPH_ID.test(list) ? '.' : list,
    );

    if (detail && !GRAPH_ID.test(detail)) return detail;

    const members = labelsOf(warning.params?.members);
    const text = WARNING_TEXT[warning.code] ?? codeWords(warning.code);

    return members.length > 0 ? `${text} (${members.join(', ')})` : text;
};

/** The original position of an edit the restored answer could not apply. */
export const savedEditPart = (warning: Warning): number | null => {
    const index = warning.params?.part_index;

    return warning.code === 'saved_edit_stale' &&
        typeof index === 'number' &&
        Number.isSafeInteger(index) &&
        index >= 0
        ? index
        : null;
};

export const savedEditNotices = (warnings: readonly Warning[] = []): Map<number, string> => {
    const notices = new Map<number, string>();

    for (const warning of warnings) {
        const index = savedEditPart(warning);
        if (index !== null && !notices.has(index)) notices.set(index, warningText(warning));
    }

    return notices;
};

/** The sentence of each warning `value` lists, once each. */
export const warningSentences = (value: unknown): string[] => [
    ...new Set(warningsOf(value).map(warningText)),
];
