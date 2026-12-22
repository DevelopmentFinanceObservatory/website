import { SITE_ORIGIN } from '../site.ts';

import type { RoadmapData, RoadmapEntryData, RoadmapTrackData } from './corpusRoadmap.ts';

/**
 * The Roadmap page's addresses and the Markdown twin of its Released view.
 * The page keeps its state in the query: `view=released`, `tab=<track>`,
 * `filter=<category>,<category>` and `release=<entry id>`, which opens that
 * entry's panel. The page leaves `tab` out of its own URL for the first
 * track until it writes a view, a filter or a release, which always names
 * the track, as the links built here do, so those URLs keep their track
 * when the corpus reorders the tracks. Entry ids are unique across
 * tracks (the docs build refuses a duplicate), so a release link names its
 * entry alone.
 */

export const ROADMAP_PATH = '/data/roadmap';
export const RELEASED_MARKDOWN_PATH = '/data/roadmap/released.md';

export type RoadmapQuery = {
    view?: 'upcoming' | 'released';
    tab?: string;
    filter?: readonly string[];
    release?: string;
};

const withQuery = (path: string, params: URLSearchParams): string => {
    // A comma separates filter ids; left unescaped it reads as the page's
    // own URLs do.
    const search = params.toString().replaceAll('%2C', ',');

    return search ? `${path}?${search}` : path;
};

/** The track a URL's `tab` opens on: the track it names, or the first one
 *  when it names none the roadmap has. */
export const trackOf = (tab: string | null, trackIds: readonly string[]): string =>
    tab && trackIds.includes(tab) ? tab : (trackIds[0] ?? '');

/** The page's address for `query`. */
export const roadmapHref = (query: RoadmapQuery): string => {
    const params = new URLSearchParams();

    if (query.view === 'released') {
        params.set('view', 'released');
    }

    if (query.tab) {
        params.set('tab', query.tab);
    }

    if (query.filter?.length) {
        params.set('filter', query.filter.join(','));
    }

    if (query.release) {
        params.set('release', query.release);
    }

    return withQuery(ROADMAP_PATH, params);
};

/** A released entry's permalink: the Released view of its track with its
 *  panel open. */
export const releaseHref = (track: string, id: string): string =>
    roadmapHref({ view: 'released', tab: track, release: id });

/** The Released view of `track` filtered to one category. */
export const categoryHref = (track: string, category: string): string =>
    roadmapHref({ view: 'released', tab: track, filter: [category] });

/** What the Markdown twin covers: one track or, with `track` null, every
 *  track, and the categories it is filtered to (none for all). */
export type ReleasedQuery = { track: string | null; filter: string[] };

export const isReleased = (
    entry: RoadmapEntryData,
): entry is RoadmapEntryData & { released_on: string } =>
    entry.status === 'released' && entry.released_on !== undefined;

/** The released entry with this id and its track, or undefined. */
export const findRelease = (
    data: RoadmapData,
    id: string | null | undefined,
): { track: RoadmapTrackData; entry: RoadmapEntryData & { released_on: string } } | undefined => {
    for (const track of data.tracks) {
        const entry = track.entries.find((candidate) => candidate.id === id);

        if (entry && isReleased(entry)) {
            return { track, entry };
        }
    }

    return undefined;
};

/** The twin's query from its URL, as the page reads its own: an unknown
 *  category is dropped. Null when `tab` names no track. */
export const releasedQuery = (params: URLSearchParams, data: RoadmapData): ReleasedQuery | null => {
    const tab = params.get('tab');
    const track = tab ? data.tracks.find((candidate) => candidate.id === tab) : undefined;

    if (tab && !track) {
        return null;
    }

    const known = new Set(
        (track ? [track] : data.tracks).flatMap((t) => t.categories.map((c) => c.id)),
    );

    return {
        track: track?.id ?? null,
        filter: (params.get('filter') ?? '').split(',').filter((id) => known.has(id)),
    };
};

const entryMarkdown = (
    track: RoadmapTrackData,
    entry: RoadmapEntryData & { released_on: string },
): string => {
    const labels = new Map(track.categories.map((c) => [c.id, c.label]));
    const categories = (entry.categories ?? []).map((id) => labels.get(id) ?? id);
    const facts = [
        `- Released: ${entry.released_on}`,
        ...(entry.version ? [`- Version: ${entry.version}`] : []),
        ...(categories.length ? [`- Categories: ${categories.join(', ')}`] : []),
        `- Link: ${SITE_ORIGIN}${releaseHref(track.id, entry.id)}`,
    ];

    return [`### ${entry.title}`, facts.join('\n'), entry.description].join('\n\n');
};

/**
 * The Released view as Markdown, for agents and for the page's copy button,
 * which builds it from the roadmap the page rendered:
 * each track the query covers, in tab order, with its released entries
 * newest first, the order the page shows them in.
 */
export const releasedMarkdown = (data: RoadmapData, query: ReleasedQuery): string => {
    const tracks = query.track
        ? data.tracks.filter((track) => track.id === query.track)
        : data.tracks;
    const pageUrl = `${SITE_ORIGIN}${roadmapHref({
        view: 'released',
        tab: query.track ?? undefined,
        filter: query.filter,
    })}`;
    const sections = tracks.map((track) => {
        const entries = track.entries
            .filter(isReleased)
            .filter(
                (entry) =>
                    query.filter.length === 0 ||
                    (entry.categories ?? []).some((id) => query.filter.includes(id)),
            )
            .sort((a, b) => b.released_on.localeCompare(a.released_on));
        const body = entries.length
            ? entries.map((entry) => entryMarkdown(track, entry)).join('\n\n')
            : 'No releases here yet.';

        return `## ${track.label}\n\n${body}`;
    });
    const labels = new Map(
        tracks.flatMap((track) => track.categories.map((c) => [c.id, c.label] as const)),
    );
    const intro = [
        'What the Development Finance Observatory has released, newest first.',
        ...(query.filter.length
            ? [`Filtered to: ${query.filter.map((id) => labels.get(id) ?? id).join(', ')}.`]
            : []),
        `The page: ${pageUrl}`,
    ].join(' ');

    return `# Roadmap: released\n\n${intro}\n\n${sections.join('\n\n')}\n`;
};
