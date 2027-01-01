/**
 * A Library artifact as its pages read it, and the list's filters. Pure, so the client list and the
 * server pages share it. An artifact shows when it has the text and, for each filter with values
 * picked, one of them.
 */

import type {
    LibraryCardCite,
    LibraryCardCredit,
    LibraryCardDates,
    LibrarySource,
    LibraryStep,
} from '../../../db/schema.ts';

export type { LibraryCardCite, LibraryCardCredit, LibraryCardDates, LibrarySource, LibraryStep };

/** The check constraint on `library_artifact.kind` has the same values. */
export const ARTIFACT_KINDS = ['chart', 'table', 'key_number', 'canvas', 'data'] as const;

export type ArtifactKind = (typeof ARTIFACT_KINDS)[number];

export const isArtifactKind = (value: unknown): value is ArtifactKind =>
    (ARTIFACT_KINDS as readonly unknown[]).includes(value);

export type ArtifactMode = 'live' | 'snapshot';

export type LibraryArtifact = {
    id: string;
    slug: string;
    shareId: string;
    kind: ArtifactKind;
    mode: ArtifactMode;
    title: string;
    description: string;
    contentTitle: string | null;
    content: string | null;
    sources: LibrarySource[];
    steps: LibraryStep[];
    topics: string[];
    /** As they were at publish, in the order the publisher's cards came in. */
    cardDates: LibraryCardDates[];
    /** One per shown data card, in page order. Each names its card when the row stores ids. */
    cardCites: LibraryCardCite[];
    publishedAt: string;
    /** The last change to the text or topics, or `publishedAt` when there was none. */
    updatedAt: string;
    revision: number;
};

export type Replacement = { slug: string; title: string };

export type WithdrawnArtifact = {
    /** For an admin's replacement picker alone. */
    id: string;
    slug: string;
    kind: ArtifactKind;
    publishedAt: string;
    withdrawnAt: string;
    replacedBy: string | null;
    /** The first published artifact down its chain of replacements. Null when there is none. */
    replacement: Replacement | null;
};

export type ReplacementChoice = { id: string; title: string };

export const KIND_LABELS: Record<ArtifactKind, string> = {
    chart: 'Chart',
    table: 'Table',
    key_number: 'Key number',
    canvas: 'Canvas',
    data: 'Data',
};

export const kindLabel = (kind: ArtifactKind): string => KIND_LABELS[kind];

export const MODE_LABELS: Record<ArtifactMode, string> = {
    live: 'Live',
    snapshot: 'Snapshot',
};

export type LibraryFilters = {
    q: string;
    types: readonly string[];
    topics: readonly string[];
    sources: readonly string[];
    statuses: readonly string[];
};

const fold = (text: string): string => text.trim().toLowerCase().replace(/\s+/g, ' ');

export const matchesText = (artifact: LibraryArtifact, q: string): boolean => {
    const needle = fold(q);

    return (
        needle === '' ||
        [
            artifact.title,
            artifact.description,
            ...artifact.topics,
            ...artifact.sources.map((source) => source.name),
        ].some((text) => fold(text).includes(needle))
    );
};

const anyOf = (picked: readonly string[], values: readonly string[]): boolean =>
    picked.length === 0 || values.some((value) => picked.includes(value));

export const filterArtifacts = (
    artifacts: readonly LibraryArtifact[],
    { q, types, topics, sources, statuses }: LibraryFilters,
): LibraryArtifact[] =>
    artifacts.filter(
        (artifact) =>
            anyOf(types, [artifact.kind]) &&
            anyOf(topics, artifact.topics) &&
            anyOf(
                sources,
                artifact.sources.map((source) => source.name),
            ) &&
            anyOf(statuses, [artifact.mode]) &&
            matchesText(artifact, q),
    );

export type FilterOption = { value: string; label: string; count: number };

const collate = (a: string, b: string) => a.localeCompare(b, 'en');

const optionsOf = (
    artifacts: readonly LibraryArtifact[],
    valuesOf: (artifact: LibraryArtifact) => readonly string[],
): FilterOption[] => {
    const counts = new Map<string, number>();

    for (const artifact of artifacts) {
        for (const value of new Set(valuesOf(artifact))) {
            counts.set(value, (counts.get(value) ?? 0) + 1);
        }
    }

    return [...counts]
        .map(([value, count]) => ({ value, label: value, count }))
        .sort((a, b) => collate(a.label, b.label));
};

const labelIn =
    (labels: Readonly<Record<string, string>>) =>
    (value: string): string =>
        Object.hasOwn(labels, value) ? labels[value] : value;

// Picked values no artifact has get a count of 0, so a stale link's pick can be unticked.
const withPicked = (
    options: FilterOption[],
    picked: readonly string[],
    labelOf: (value: string) => string,
): FilterOption[] => [
    ...options,
    ...picked
        .filter((value) => !options.some((option) => option.value === value))
        .map((value) => ({ value, label: labelOf(value), count: 0 })),
];

const NO_PICKS: Omit<LibraryFilters, 'q'> = { types: [], topics: [], sources: [], statuses: [] };

export const filterOptions = (
    artifacts: readonly LibraryArtifact[],
    picked: Omit<LibraryFilters, 'q'> = NO_PICKS,
) => {
    const fixed = <K extends string>(labels: Record<K, string>, pick: (a: LibraryArtifact) => K) =>
        (Object.keys(labels) as K[])
            .map((value) => ({
                value,
                label: labels[value],
                count: artifacts.filter((artifact) => pick(artifact) === value).length,
            }))
            .filter((option) => option.count > 0);
    const asIs = (value: string) => value;

    return {
        types: withPicked(
            fixed(KIND_LABELS, (artifact) => artifact.kind),
            picked.types,
            labelIn(KIND_LABELS),
        ),
        topics: withPicked(
            optionsOf(artifacts, (artifact) => artifact.topics),
            picked.topics,
            asIs,
        ),
        sources: withPicked(
            optionsOf(artifacts, (artifact) => artifact.sources.map((source) => source.name)),
            picked.sources,
            asIs,
        ),
        statuses: withPicked(
            fixed(MODE_LABELS, (artifact) => artifact.mode),
            picked.statuses,
            labelIn(MODE_LABELS),
        ),
    };
};

// A bar, since source names contain commas.
const SEPARATOR = '|';

export const parseList = (raw: string | null): string[] =>
    [...new Set((raw ?? '').split(SEPARATOR))].filter(Boolean);

export const serializeList = (values: readonly string[]): string | null =>
    values.length > 0 ? values.join(SEPARATOR) : null;

export const artifactPath = (slug: string): string => `/library/${slug}`;

export const LIBRARY_AUTHOR = 'Development Finance Observatory';

const DATE = new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
});

/** A UTC day: "12 December 2026". */
export const libraryDate = (moment: string | Date): string => DATE.format(new Date(moment));

export const textUpdated = (artifact: Pick<LibraryArtifact, 'publishedAt' | 'updatedAt'>) =>
    new Date(artifact.updatedAt).getTime() > new Date(artifact.publishedAt).getTime();
