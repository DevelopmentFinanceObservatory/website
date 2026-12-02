/**
 * The other datasets a part offers (`Part.dataset_options`). The API decides which datasets
 * qualify and builds each option's complete request. This module reads the list and writes a
 * row's text. It is pure and has no React.
 */

import { type DatasetEntriesOverride, foldDatasetEntries } from './datasetEntries.ts';
import {
    type DatasetOption,
    type DatasetResubmitEntry,
    type HydratedPart,
    knownPart,
    type Part,
} from './types.ts';

/** The options a part carries; none when the member is absent, null or empty. */
export const partDatasetOptions = (part: Pick<Part, 'dataset_options'> | null | undefined) =>
    part?.dataset_options ?? [];

/** The options a no_data part's block lists as cards: the datasets the API checked hold data
 *  for the question. None on any other part, and none when the list is absent or empty. */
export const noDataDatasetOptions = (part: Part | null | undefined): readonly DatasetOption[] =>
    knownPart(part)?.status === 'no_data' ? partDatasetOptions(part) : [];

/** Whether a source menu has anything to show: another source of the answer's own facets, or
 *  another dataset. With neither, the menu does not open. */
export const sourceMenuHasChoice = (
    sourceOptionCount: number,
    datasetOptions: readonly DatasetOption[],
): boolean => sourceOptionCount > 0 || datasetOptions.length > 0;

/** The years as a reader writes them: runs of consecutive years joined with an en dash, runs
 *  separated by commas ("2019, 2021–2023"). */
export const yearsLabel = (years: readonly number[]): string => {
    const sorted = [...new Set(years)].sort((a, b) => a - b);
    const runs: [number, number][] = [];

    for (const year of sorted) {
        const last = runs.at(-1);

        if (last && year === last[1] + 1) last[1] = year;
        else runs.push([year, year]);
    }

    return runs.map(([from, to]) => (from === to ? `${from}` : `${from}–${to}`)).join(', ');
};

/** A row's detail line: the measure the dataset reports, marked when it differs from the
 *  answer's, then the years it holds ("ODA disbursements (a different measure) · 2021–2023"). */
export const datasetOptionDetail = (option: DatasetOption): string => {
    const measure = option.measure_differs
        ? [option.measure_label, '(a different measure)'].filter(Boolean).join(' ')
        : option.measure_label;

    return [measure, yearsLabel(option.years)].filter(Boolean).join(' · ');
};

/** One part's "Other datasets" group in a source menu. A response of several parts names the
 *  part, since a pick re-asks only that part. */
export type DatasetOptionGroup = {
    partIndex: number;
    title: string;
    options: readonly DatasetOption[];
};

/** The "Other datasets" groups of a source menu over `parts`, one per part that offers any, in
 *  part order. A shared source token passes every part; a part's own token passes that part with
 *  the response's `partCount`. */
export const datasetOptionGroups = (
    parts: readonly {
        index: number;
        variableText: string | null;
        part?: Pick<Part, 'dataset_options'> | null;
    }[],
    partCount: number,
): DatasetOptionGroup[] =>
    parts.flatMap(({ index, variableText, part }) => {
        const options = partDatasetOptions(part);

        if (options.length === 0) return [];

        const title =
            partCount > 1 && variableText ? `Other datasets for ${variableText}` : 'Other datasets';

        return [{ partIndex: index, title, options }];
    });

/** The post a pick of `option` on part `partIndex` makes. With nothing `carried` (no edit
 *  post in flight) it posts the option's entries as the API built them. With an unconfirmed
 *  edit in flight it folds that edit onto them and keeps the option's own entry at its part.
 *  Either way `overrides` records the pick, so an edit that supersedes this post keeps it. */
export const datasetOptionPost = ({
    option,
    partIndex,
    carried,
    parts,
}: {
    option: DatasetOption;
    partIndex: number;
    carried: readonly DatasetEntriesOverride[];
    parts: HydratedPart[];
}): { entries: DatasetResubmitEntry[]; overrides: DatasetEntriesOverride[] } => {
    const pick: DatasetEntriesOverride = {
        index: partIndex,
        entry: option.input.entries[partIndex],
    };
    const overrides = [...carried, pick];

    return {
        entries:
            carried.length === 0
                ? [...option.input.entries]
                : foldDatasetEntries(option.input.entries, parts, overrides),
        overrides,
    };
};
