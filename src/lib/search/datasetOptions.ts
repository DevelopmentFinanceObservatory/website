/**
 * The other datasets a part offers (`Part.dataset_options`). The API decides which datasets
 * qualify and builds each option's complete request; this module only reads the list and words a
 * row. Pure; no React.
 */

import type { DatasetOption, Part } from './types';

/** The options a part carries; none when the member is absent, null or empty. */
export const partDatasetOptions = (part: Pick<Part, 'dataset_options'> | null | undefined) =>
    part?.dataset_options ?? [];

/** Whether a source menu has anything to show: another source of the answer's own facets, or
 *  another dataset. A menu with neither opens no menu. */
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

/** A row's detail line: the measure the dataset reports, then the years it holds
 *  ("ODA disbursements · 2021–2023"). */
export const datasetOptionDetail = (option: DatasetOption): string =>
    [option.measure_label, yearsLabel(option.years)].filter(Boolean).join(' · ');
