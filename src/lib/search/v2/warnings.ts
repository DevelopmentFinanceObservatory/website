import { asRecord } from '../../asRecord.ts';
import { sourceDateText } from '../../sources/updateDates.ts';
import type { Warning } from './types.ts';

/** The codes of figures that count some amounts twice, or may. */
const OVERLAP_CODES: ReadonlySet<string> = new Set(['places_or_donors_overlap', 'amounts_overlap']);

export const isOverlap = (code: string): boolean => OVERLAP_CODES.has(code);

/** An entry with no code is left out, and so is a `detail` or `params` of another type than the
 *  contract's. */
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

export const labelsOf = (value: unknown): string[] =>
    Array.isArray(value) ? value.filter(isLabelled).map((node) => node.label) : [];

/** For a warning with no detail, by code (the contract's `x-warning-codes`). `loose_match` is left
 *  to the Closest match notice. */
const WARNING_TEXT: Record<string, string> = {
    not_refreshed: 'The source has not been refreshed recently; the figures may be out of date',
    binding_folded: 'This part asks for the same data as an earlier part and is answered with it',
    members_left_out: 'Some members of the group are left out',
    group_total_differs: "The members' sum differs from the group's published total",
    unit_per_series: 'Each series is in its own unit',
    sums_components: 'The series adds its components together',
    splices_components: 'The series joins its components end to end',
    saved_edit_stale: 'A saved edit no longer matches this answer',
};

/** The first day on which the data of the `not_kept` warnings goes, such as "22 January 2027". Null
 *  where none gives a date. */
export const keptUntil = (warnings: readonly Warning[]): string | null => {
    const [first] = warnings
        .flatMap(({ code, params }) => {
            const at = code === 'not_kept' ? params?.expires_at : null;

            return typeof at === 'string' && Number.isFinite(Date.parse(at)) ? [at] : [];
        })
        .toSorted((a, b) => Date.parse(a) - Date.parse(b));

    return first === undefined ? null : sourceDateText(first);
};

const codeWords = (code: string): string => {
    const words = code.replaceAll('_', ' ');

    return words.charAt(0).toUpperCase() + words.slice(1);
};

/** The API's detail names the members it is about, so it is used even for a code the page knows.
 *  Without one, the line is the code's text or words and the members in `params`. */
export const warningText = (warning: Warning): string => {
    if (warning.detail) return warning.detail;

    const members = labelsOf(warning.params?.members);
    const text = WARNING_TEXT[warning.code] ?? codeWords(warning.code);

    return members.length > 0 ? `${text} (${members.join(', ')})` : text;
};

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

export const warningSentences = (value: unknown): string[] => [
    ...new Set(warningsOf(value).map(warningText)),
];
