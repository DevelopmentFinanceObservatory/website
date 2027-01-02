/** Pure logic behind the warning lines the results page draws: the table
 *  caption, the download panel's note, the "About this answer" notes, and
 *  the note an edit that left no data leaves. Each part's departures state
 *  how the answer differs from the request, so the page reads exactly the
 *  codes named here and shows no other warning code. Also collapses duplicate "Open Studio" hand-off panels to one, and
 *  writes per-part step progress text. */

import { capitalise } from '../capitalise.ts';
import type { UnreadableReason } from './frozenObservations.ts';
import { measureVarianceNotes, type MeasureMenuSpec } from './measureMenu.ts';
import { offersAmbiguousPicker } from './parsedEdit.ts';
import {
    coverageSentence,
    markedTotalColumns,
    noDataCallout,
    seriesPreviewCaptions,
    type SlotOptionsEntry,
} from './view.ts';
import type { NoDataPart, SpecReading, Warning } from './types.ts';

const andList = (labels: string[]): string =>
    new Intl.ListFormat('en-GB', { type: 'conjunction' }).format(labels);

const asSentence = (message: string): string => {
    const text = message.trim();

    if (!text) {
        return '';
    }

    const capitalised = capitalise(text);

    return /[.!?]$/.test(capitalised) ? capitalised : `${capitalised}.`;
};

/** Codes the table caption explains, since each describes what the preview
 *  holds. `observations_series_truncated` reads its counts through
 *  view.ts's seriesPreviewCaptions; the rest read as the API wrote them. */
export const CAPTION_WARNING_CODES: ReadonlySet<string> = new Set([
    'observations_series_truncated',
    'variables_clamped',
    'observations_scope_partial',
]);

/** Codes the download panel explains: what a download will hold. */
export const DOWNLOAD_WARNING_CODES: ReadonlySet<string> = new Set(['membership_unverified']);

/** Codes the "About this answer" panel explains: a year the question left
 *  open (the Years row's note, from view.ts's buildWhySummary), UN reads
 *  that failed, and a scope choice the question stated that the answer
 *  leaves out (the API's own sentence). The place, role and slot defaults it states come from the
 *  part's `assumptions`. */
export const ABOUT_WARNING_CODES: ReadonlySet<string> = new Set([
    'time_window_defaulted',
    'un_system_unavailable',
    'stated_choice_not_applied',
]);

type CaptionPart = {
    variableText: string | null;
    spec: SpecReading | null;
    warnings?: Pick<Warning, 'code' | 'message' | 'params'>[];
};

/** The line that says what a marked total row is, shown with the rows
 *  `markedTotalColumns` marks. */
export const TOTALS_NOTE =
    'Rows marked total already include other rows of the table, so do not add them to the rest.';

/** The table caption's lines for the parts the table shows: the
 *  series-preview count (seriesPreviewCaptions) and every other caption
 *  code's message, each once per part, labelled by variable text when the
 *  table holds more than one part, then the do-not-sum line when the table
 *  marks totals. */
export function tableCaptionNotes(parts: CaptionPart[]): string[] {
    const lines = new Set(seriesPreviewCaptions(parts));

    for (const part of parts) {
        const label = parts.length > 1 && part.variableText ? `${part.variableText}: ` : '';

        for (const warning of part.warnings ?? []) {
            if (
                warning.code === 'observations_series_truncated' ||
                !CAPTION_WARNING_CODES.has(warning.code)
            ) {
                continue;
            }

            const text = asSentence(warning.message);

            if (text) lines.add(`${label}${text}`);
        }
    }

    if (markedTotalColumns(parts).size > 0) {
        lines.add(TOTALS_NOTE);
    }

    return [...lines];
}

/** The download panel's note, or null, read from the warnings of the part
 *  the download is built from. The warning's own text speaks of member
 *  probes and carries no params, so the note is one fixed sentence. */
export function downloadNote(
    warnings: readonly Pick<Warning, 'code'>[] | null | undefined,
): string | null {
    return (warnings ?? []).some((warning) => DOWNLOAD_WARNING_CODES.has(warning.code))
        ? 'The search could not confirm every series behind this answer, so a download may hold different series from the ones shown.'
        : null;
}

/** A warning param that holds a list of strings, or [] for one that holds a number or a
 *  string. */
const listParam = (value: number | string | string[] | undefined): string[] =>
    Array.isArray(value) ? value : [];

/** The "Data not available" line for a part's failed UN reads, read from
 *  the `variables` and `variable_labels` params of its
 *  `un_system_unavailable` warnings (dfo-apis un_system.py
 *  un_unavailable_warning). The same warning's `places` param names places
 *  the UN refused, which the part states as an entity_unavailable departure,
 *  so those are left out. Each variable is named by its label, and a
 *  variable with no label is counted, so no dcid reaches the reader. A
 *  warning with no params means the UN search itself was unavailable, which
 *  one site sentence states. Empty when no read failed. */
export function unSystemFailedReads(
    warnings: readonly Pick<Warning, 'code' | 'params'>[] | null | undefined,
): string[] {
    const unavailable = (warnings ?? []).filter(
        (warning) => warning.code === 'un_system_unavailable',
    );

    // A warning with no params says the UN search itself failed, not a read.
    if (unavailable.some((warning) => !warning.params)) {
        return [
            'The UN System Data Commons could not be searched, so the answer holds no UN data.',
        ];
    }

    // Each variable's label, empty where the warning holds none.
    const labels = new Map(
        unavailable.flatMap((warning) => {
            const names = listParam(warning.params?.variable_labels);

            return listParam(warning.params?.variables).map(
                (dcid, at) => [dcid, names[at] ?? ''] as const,
            );
        }),
    );

    if (labels.size === 0) return [];

    const named = [...new Set([...labels.values()].filter(Boolean))];
    const unnamed = [...labels.values()].filter((label) => !label).length;
    const counted =
        unnamed === 0
            ? []
            : [`${unnamed} ${named.length > 0 ? 'other ' : ''}variable${unnamed === 1 ? '' : 's'}`];
    const pronoun = labels.size === 1 ? 'it' : 'them';

    return [
        `The UN System Data Commons could not be read for ${andList([...named, ...counted])}, so the answer holds no UN data for ${pronoun}.`,
    ];
}

export type AboutAnswerNotes = {
    /** the answer line ("2024 is the latest year with data: 152 values…"),
     *  null without a headline */
    coverage: string | null;
    /** one line per varying fact the measure menu cannot offer */
    variance: string[];
    /** UN reads that failed */
    unavailable: string[];
    /** the API's sentence for each stated choice the answer leaves out */
    statedChoices: string[];
};

/** The notes "About this answer" shows for one definite part beside its
 *  facts: the answer line, what varies, the UN reads and the stated
 *  choices left out that `ABOUT_WARNING_CODES` names. What the part assumed sits on the fact
 *  rows (view.ts's buildWhySummary). */
export function aboutAnswerNotes(
    spec: MeasureMenuSpec,
    warnings: readonly Warning[] | null | undefined,
    optionsBySpec: Record<string, Record<string, SlotOptionsEntry>>,
): AboutAnswerNotes {
    const about = (warnings ?? []).filter((warning) => ABOUT_WARNING_CODES.has(warning.code));

    return {
        coverage: coverageSentence(spec),
        variance: measureVarianceNotes(spec, optionsBySpec),
        unavailable: unSystemFailedReads(about),
        statedChoices: [
            ...new Set(
                about
                    .filter((warning) => warning.code === 'stated_choice_not_applied')
                    .map((warning) => asSentence(warning.message))
                    .filter(Boolean),
            ),
        ],
    };
}

/** The line an edit whose candidates no longer return data leaves beside
 *  the sentence, or null. It reports the edit, not the request, so no
 *  departure states it. */
export function collapsedCandidatesNote(
    warnings: readonly Pick<Warning, 'code'>[] | null | undefined,
): string | null {
    return (warnings ?? []).some((warning) => warning.code === 'candidates_collapsed_no_data')
        ? 'The candidates from that edit no longer return data. See the options below, or start a new search.'
        : null;
}

/** The no_data parts SearchCards renders: every one except a part with a
 *  slot token whose own "Choose a Match" picker SearchSentence renders
 *  (offersAmbiguousPicker). A slotted ambiguous part the picker refuses
 *  keeps its card, so it still gets its callout and Studio hand-off. */
export function noDataCardParts<T extends { index: number; part: unknown }>(
    parts: T[],
    isSlotted: (index: number) => boolean,
): T[] {
    return parts.filter(
        (entry) =>
            (entry.part as { status?: string } | null)?.status === 'no_data' &&
            !(offersAmbiguousPicker(entry.part) && isSlotted(entry.index)),
    );
}

/** True when the part draws the generic Studio hand-off callout below the
 *  sentence: a no_data part with no "Choose a Match" picker
 *  (offersAmbiguousPicker) whose noDataCallout is 'studio'. A flagged or
 *  alternate callout, the nearest_real cards, a picker, and every other
 *  status offer no Studio of their own. */
export function offersStudioCallout(part: unknown, question?: string | null): boolean {
    const noDataPart = part as Partial<
        Pick<NoDataPart, 'status' | 'no_data' | 'variable_text'>
    > | null;

    return (
        noDataPart?.status === 'no_data' &&
        !offersAmbiguousPicker(part) &&
        noDataCallout(noDataPart, question)?.kind === 'studio'
    );
}

/** Collapses every no_data part whose callout is the generic 'studio'
 *  hand-off down to the first, or to none when the page already offers
 *  Studio (`studioOffered`, the search API's route offer). A flagged/alternate
 *  callout, the nearest_real fallback, or a part offersAmbiguousPicker
 *  accepts (its own "Choose a Match" picker, not the generic panel) keeps
 *  rendering once per part since each carries that part's own text or its
 *  own picker. */
export function studioHandoffParts<T extends { part: unknown }>(
    noDataParts: T[],
    question?: string | null,
    studioOffered = false,
): T[] {
    let seenStudio = studioOffered;

    return noDataParts.filter((entry) => {
        if (!offersStudioCallout(entry.part, question)) return true;
        if (seenStudio) return false;

        seenStudio = true;
        return true;
    });
}

export function resolvedPartCount(partSteps: string[][], expectedCount: number): number {
    return partSteps.slice(0, expectedCount).filter((steps) => steps.includes('answer')).length;
}

/** The engine's own pipeline step names, read by a person rather than an
 *  engineer. recall/shape/bind all read as "Finding the measure": none of
 *  the three means anything on its own to someone who isn't the engine. */
const STEP_PHRASES: Record<string, string> = {
    extract: 'Reading your question',
    recall: 'Finding the measure',
    shape: 'Finding the measure',
    bind: 'Finding the measure',
    materialise: 'Fetching data',
    answer: 'Preparing the answer',
};

/** The reader-facing phrase for the latest step to have run, or null before
 *  anything has (or for a step name this map doesn't cover). */
export function stepPhrase(steps: string[]): string | null {
    const last = steps[steps.length - 1];
    return last ? (STEP_PHRASES[last] ?? null) : null;
}

/** "N of M parts resolved" for two or more expected parts. For a single
 *  part, the reader phrase for its latest step instead (see stepPhrase),
 *  since that's where its real latency lives. Empty until anything has
 *  arrived. */
export function progressSuffix(
    sharedSteps: string[],
    partSteps: string[][],
    expectedCount: number,
): string {
    if (expectedCount > 1) {
        const resolved = resolvedPartCount(partSteps, expectedCount);
        return `${resolved} of ${expectedCount} parts resolved`;
    }

    return stepPhrase([...sharedSteps, ...(partSteps[0] ?? [])]) ?? '';
}

/** The snapshot toolbar's note on datasets whose frozen rows could not be
 *  read and so show live data. `allLive` is true when no dataset on the page
 *  is frozen. */
export type SnapshotLiveNote = { text: string; allLive: boolean };

/** The note for a snapshot page given its datasets (spec_id and the name the
 *  page shows) and the spec_ids whose snapshot read failed, with why. Null when
 *  every dataset read back. */
export function snapshotLiveNote(
    datasets: { specId: string; name: string }[],
    unreadable: ReadonlyMap<string, UnreadableReason>,
): SnapshotLiveNote | null {
    const live = datasets.filter((dataset) => unreadable.has(dataset.specId));

    if (unreadable.size === 0) {
        return null;
    }

    const allLive = live.length === datasets.length;
    const reasons = new Set(live.map((dataset) => unreadable.get(dataset.specId)));

    if (allLive && reasons.size < 2) {
        return {
            text: reasons.has('withdrawn')
                ? 'The data saved in this link was withdrawn. These figures are live data.'
                : 'The frozen snapshot could not be loaded. These figures are live data.',
            allLive,
        };
    }

    const namesFor = (reason: UnreadableReason) => [
        ...new Set(
            live
                .filter((dataset) => unreadable.get(dataset.specId) === reason)
                .map((dataset) => dataset.name),
        ),
    ];
    const withdrawn = namesFor('withdrawn');
    // A name two datasets share is said once.
    const failed = namesFor('failed').filter((name) => !withdrawn.includes(name));

    if (live.length === 0) {
        return null;
    }

    return {
        text: [
            withdrawn.length > 0 &&
                `${andList(withdrawn)} ${withdrawn.length === 1 ? 'shows' : 'show'} live data because the data saved in this link was withdrawn.`,
            failed.length > 0 &&
                (failed.length === 1
                    ? `${failed[0]} shows live data because its snapshot could not be loaded.`
                    : `${andList(failed)} show live data because their snapshots could not be loaded.`),
        ]
            .filter(Boolean)
            .join(' '),
        allLive,
    };
}
