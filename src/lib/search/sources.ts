/**
 * The sources a part lists (`Part.sources`): the datasets that can answer the part's question and
 * the other publishers of its own series. The API decides every row, its state and its complete
 * request; this module turns the list into menu rows and posts a pick as the row sent it. While a
 * part carries no `sources` list it reads the API's `dataset_options` into the same rows.
 * It is pure and has no React.
 */

import { type DatasetEntriesOverride, foldDatasetEntries } from './datasetEntries.ts';
import { datasetOptionDetail, noDataDatasetOptions, partDatasetOptions } from './datasetOptions.ts';
import {
    type DatasetResubmitEntry,
    type HydratedPart,
    knownPart,
    type Part,
    type PartSource,
    type PartSources,
    type Resolution,
    type SourceGreyReason,
} from './types.ts';

/** Why a greyed row offers no pick, as the reader says it. A code not named here reads as the
 *  general case. */
const REASONS: Record<SourceGreyReason, string> = {
    source_excluded: 'Left out by your question',
    role_not_published: 'Publishes no figure for this provider or recipient',
    no_counterpart: 'Has no counterpart for part of this question',
    not_declared: 'Does not declare part of this question',
    measure_not_published: 'Does not publish the measure asked for',
    facet_not_available: 'Holds no figures in the unit, method or source asked for',
    no_data: 'No data for this question',
    mint_failed: 'Cannot be offered right now',
};

const UNKNOWN_REASON = 'Cannot answer this question';

/** How a row's figures differ from the first answer's beyond the measure. A code not named here
 *  is left off the row. */
const CAVEATS: Record<string, string> = {
    overlapping_reporters: 'reporters overlap',
    concept_narrower: 'covers less',
    concept_broader: 'covers more',
    concept_overlapping: 'covers something different',
};

export const sourceReasonLabel = (code: string | null | undefined): string =>
    (code && Object.hasOwn(REASONS, code) && REASONS[code as SourceGreyReason]) || UNKNOWN_REASON;

export const sourceCaveatLabel = (code: string): string | null => CAVEATS[code] ?? null;

/** One row of a source menu. An `offered` row that is not `current` carries the `request` a pick
 *  posts; a greyed row says why in `detail` and cannot be picked. */
export type SourceRow = {
    key: string;
    label: string;
    current: boolean;
    status: 'offered' | 'greyed';
    detail: string;
    request: PartSource['request'];
    /** True on a row read from `dataset_options`, whose pick folds an unconfirmed edit onto its
     *  request. A `sources` row posts its request as sent, so its pick waits for the edit. */
    foldsEdits: boolean;
};

/** The years a source holds as a reader writes them ("2024", "2019–2024"). */
const yearSpanLabel = (years: NonNullable<PartSource['years']>): string =>
    years.first === years.last ? `${years.first}` : `${years.first}–${years.last}`;

/** A row's detail line. An offered row names its measure, marked when it differs from the first
 *  answer's, then its years and caveats; a greyed row gives its reason. */
export const sourceDetail = (source: PartSource): string => {
    if (source.status === 'greyed') return sourceReasonLabel(source.reason);

    const measure = source.measure_differs
        ? [source.measure_label, '(a different measure)'].filter(Boolean).join(' ')
        : source.measure_label;
    const caveats = (source.caveats ?? [])
        .map(sourceCaveatLabel)
        .filter((text): text is string => text != null)
        .join(', ');

    return [measure, source.years && yearSpanLabel(source.years), caveats]
        .filter(Boolean)
        .join(' · ');
};

/** The part's `sources` list; null when the part carries none, the `dataset_options` shape. */
export const partSources = (part: Pick<Part, 'sources'> | null | undefined) =>
    part?.sources?.length ? part.sources : null;

/** The part's rows: its `sources`, else its `dataset_options` as offered rows. */
export const partSourceRows = (
    part: Pick<Part, 'sources' | 'dataset_options'> | null | undefined,
): SourceRow[] => {
    const sources = partSources(part);

    if (sources) {
        // The default row, which returns the part to its default source, leads the list.
        const ordered = [
            ...sources.filter((source) => source.kind === 'default'),
            ...sources.filter((source) => source.kind !== 'default'),
        ];

        return ordered.map((source) => ({
            key: source.key,
            label: source.label,
            current: source.current,
            status: source.status,
            detail: sourceDetail(source),
            request: source.request,
            foldsEdits: false,
        }));
    }

    // The `dataset_options` shape; delete this branch with that field.
    return partDatasetOptions(part).map((option) => ({
        key: option.dataset.ref,
        label: option.dataset.label,
        current: false,
        status: 'offered',
        detail: datasetOptionDetail(option),
        request: option.input,
        foldsEdits: true,
    }));
};

/** Whether a row can be picked: offered, not the answer's own, and carrying its request. */
export const isPickable = (row: SourceRow): boolean =>
    row.status === 'offered' && !row.current && row.request != null;

/** The rows a no_data part's block lists as recovery cards: the sources that hold data for the
 *  question. None on any other part. */
export const noDataSourceRows = (part: Part | null | undefined): SourceRow[] => {
    if (knownPart(part)?.status !== 'no_data') return [];

    const sources = partSources(part);

    return sources
        ? partSourceRows(part).filter(isPickable)
        : // The `dataset_options` shape; delete this branch with that field.
          noDataDatasetOptions(part).map((option) => ({
              key: option.dataset.ref,
              label: option.dataset.label,
              current: false,
              status: 'offered' as const,
              detail: datasetOptionDetail(option),
              request: option.input,
              foldsEdits: true,
          }));
};

/** Whether the part's own menu lists its `sources`: the list is non-empty, its rows pickable or
 *  greyed alike, since the API builds it from the same provenance facet options the facet menu
 *  would offer. Only a part with no list (an older API) keeps the facet menu. */
export const listsSources = (part: Pick<Part, 'sources' | 'dataset_options'> | null | undefined) =>
    partSources(part) != null;

/** Whether a source menu has anything to show: another source of the answer's own facets, or
 *  a row other than the answer's own. With neither, the menu does not open. */
export const sourceMenuHasChoice = (
    sourceOptionCount: number,
    rows: readonly SourceRow[],
): boolean => sourceOptionCount > 0 || rows.some((row) => !row.current);

/** One part's group of rows in a source menu. A response of several parts names the part, since
 *  a pick re-asks only that part. */
export type SourceRowGroup = {
    partIndex: number;
    title: string;
    rows: readonly SourceRow[];
};

/** The row groups of a source menu over `parts`, one per part that lists any, in part order. A
 *  shared source token passes every part; a part's own token passes that part with the
 *  response's `partCount`. */
export const sourceRowGroups = (
    parts: readonly {
        index: number;
        variableText: string | null;
        part?: Pick<Part, 'sources' | 'dataset_options'> | null;
    }[],
    partCount: number,
): SourceRowGroup[] =>
    parts.flatMap(({ index, variableText, part }) => {
        const rows = partSourceRows(part);

        if (rows.length === 0) return [];

        const title =
            partCount > 1 && variableText
                ? `Datasets for ${variableText}`
                : partSources(part)
                  ? 'Datasets'
                  : 'Other datasets';

        return [{ partIndex: index, title, rows }];
    });

/** The post a pick of `request` on part `partIndex` makes. With nothing `carried` (no edit post in
 *  flight) it posts the request as the API built it. With an unconfirmed edit in flight it
 *  folds that edit onto it and keeps the request's own entry at its part; only a row read from
 *  `dataset_options` passes `carried` (`SourceRow.foldsEdits`). Either way `overrides` records
 *  the pick, so an edit that supersedes this post keeps it. */
export const sourcePost = ({
    request,
    partIndex,
    carried,
    parts,
}: {
    request: NonNullable<PartSource['request']>;
    partIndex: number;
    carried: readonly DatasetEntriesOverride[];
    parts: HydratedPart[];
}): { entries: DatasetResubmitEntry[]; overrides: DatasetEntriesOverride[] } => {
    const pick: DatasetEntriesOverride = { index: partIndex, entry: request.entries[partIndex] };
    const overrides = [...carried, pick];

    return {
        entries:
            carried.length === 0
                ? [...request.entries]
                : foldDatasetEntries(request.entries, parts, overrides),
        overrides,
    };
};

/** `response` with each entry's list in place of the `sources` of the part at its `part_index`,
 *  as sent. A list applies only to a definite part answering with `specId`, the Spec the event
 *  names, so an event from a superseded answer changes nothing. */
export const applyPartSources = (
    response: Resolution,
    specId: string,
    entries: readonly PartSources[],
): Resolution => {
    if (entries.length === 0) return response;

    const parts = response.parts.map((part, index) => {
        const entry = entries.find((candidate) => candidate.part_index === index);
        const known = knownPart(part);

        return entry && known?.status === 'definite' && known.spec.spec_id === specId
            ? { ...part, sources: entry.sources }
            : part;
    });

    return { ...response, parts };
};
