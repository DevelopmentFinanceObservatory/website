/**
 * The Roadmap page content, built from the roadmap of the docs corpus version
 * the site serves (src/lib/roadmap): the tracks in tab order, each with its
 * categories and its entries, split into the upcoming stages and the
 * released timeline.
 */

import type { RoadmapData } from '@/lib/roadmap/corpusRoadmap';

// The hero tabs: one per track.
export type RoadmapArea = string;

// The filter chips: each track brings its own categories. They carry no
// colour of their own, so the chips take the house palette in order.
export type RoadmapGroup = string;

const CHIP_COLORS = ['#5fe9c9', '#5cb6ff', '#ff7b5a', '#7ee36b', '#b8c0ff', '#fdeb82'];

export type RoadmapGroupChip = { id: RoadmapGroup; label: string; color: string };

// Upcoming: how far along an entry is — the three sections of the view.
export type RoadmapStage = 'development' | 'planned' | 'consideration';

export const ROADMAP_STAGES: { id: RoadmapStage; label: string }[] = [
    { id: 'development', label: 'In Development' },
    { id: 'planned', label: 'Planned' },
    { id: 'consideration', label: 'Under Consideration' },
];

const STAGE_OF: Record<string, RoadmapStage> = {
    'in-development': 'development',
    planned: 'planned',
    'under-consideration': 'consideration',
};

export type UpcomingEntry = {
    id: string;
    area: RoadmapArea;
    groups: RoadmapGroup[];
    stage: RoadmapStage;
    title: string;
    text: string;
    // "Q3 2026", from the track's sortable "2026-Q3".
    expected?: string;
};

export type ReleaseEntry = {
    id: string;
    area: RoadmapArea;
    groups: RoadmapGroup[];
    // ISO date; the timeline groups by year and prints "June 12, 2026".
    date: string;
    title: string;
    text: string;
    version?: string;
};

const quarter = (sortable?: string): string | undefined => {
    const match = sortable?.match(/^(\d{4})-(Q[1-4])$/);

    return match ? `${match[2]} ${match[1]}` : sortable;
};

/** What the page draws: the tabs, each tab's chips, and the entries of every
 *  track, upcoming soonest first and released in track order. */
export type RoadmapView = {
    areas: { id: RoadmapArea; label: string }[];
    groupsByArea: Record<RoadmapArea, RoadmapGroupChip[]>;
    upcoming: UpcomingEntry[];
    releases: ReleaseEntry[];
};

export const roadmapView = ({ tracks }: RoadmapData): RoadmapView => {
    const entries = tracks.flatMap((track) =>
        track.entries.map((entry) => ({ area: track.id, entry })),
    );

    return {
        areas: tracks.map(({ id, label }) => ({ id, label })),
        groupsByArea: Object.fromEntries(
            tracks.map((track) => [
                track.id,
                track.categories.map((category, index) => ({
                    ...category,
                    color: CHIP_COLORS[index % CHIP_COLORS.length]!,
                })),
            ]),
        ),
        upcoming: entries
            .filter(({ entry }) => entry.status !== 'released')
            .sort((a, b) => (a.entry.expected ?? '9').localeCompare(b.entry.expected ?? '9'))
            .map(({ area, entry }) => ({
                id: entry.id,
                area,
                groups: entry.categories ?? [],
                stage: STAGE_OF[entry.status] ?? 'consideration',
                title: entry.title,
                text: entry.description,
                expected: quarter(entry.expected),
            })),
        releases: entries.flatMap(({ area, entry }) =>
            entry.status === 'released' && entry.released_on
                ? [
                      {
                          id: entry.id,
                          area,
                          groups: entry.categories ?? [],
                          date: entry.released_on,
                          title: entry.title,
                          text: entry.description,
                          version: entry.version,
                      },
                  ]
                : [],
        ),
    };
};
