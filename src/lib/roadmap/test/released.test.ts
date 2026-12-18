/**
 * The Roadmap page's addresses and the Released view's Markdown twin
 * (released.ts), over the fixture corpus's roadmap.
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';

import { urlAfterWrite } from '../../../hooks/urlAfterWrite.ts';
import { SITE_ORIGIN } from '../../site.ts';
import { readCorpusRoadmap } from '../corpusRoadmap.ts';
import {
    findRelease,
    releasedMarkdown,
    releasedQuery,
    releaseHref,
    roadmapHref,
    trackOf,
} from '../released.ts';

const ROADMAP = readCorpusRoadmap(
    path.join(import.meta.dirname, '../../docs/test/fixtures/corpus'),
)!;

const HREFS: [Parameters<typeof roadmapHref>[0], string][] = [
    [{}, '/data/roadmap'],
    [{ view: 'upcoming', tab: 'data' }, '/data/roadmap?tab=data'],
    [
        { view: 'released', tab: 'platform', filter: ['charts', 'website'], release: 'maps' },
        '/data/roadmap?view=released&tab=platform&filter=charts,website&release=maps',
    ],
];

for (const [query, href] of HREFS) {
    test(`roadmapHref ${JSON.stringify(query)}`, () => {
        assert.equal(roadmapHref(query), href);
    });
}

test('a permalink names its track and reads back as the release it names', () => {
    const dataEntry = ROADMAP.tracks[0]!.entries.find((e) => e.status === 'released')!;

    assert.equal(
        new URL(releaseHref('data', dataEntry.id), SITE_ORIGIN).searchParams.get('tab'),
        'data',
        'a first-track permalink names its track, so a reordering keeps it',
    );

    const href = new URL(releaseHref('platform', 'card-notes-in-card-foot'), SITE_ORIGIN);
    const found = findRelease(ROADMAP, href.searchParams.get('release'));

    assert.equal(href.searchParams.get('tab'), 'platform');
    assert.equal(href.searchParams.get('view'), 'released');
    assert.equal(found?.track.id, 'platform');
    assert.equal(findRelease(ROADMAP, 'iati'), undefined, 'an upcoming entry has no permalink');
});

test('a release or a filter the page writes on its first track reopens on that track after a reorder', () => {
    const data = ROADMAP.tracks[0]!;
    const release = data.entries.find((e) => e.status === 'released')!;
    const category = release.categories![0]!;
    // The first track's page leaves `tab` out; each write names it, as Roadmap.tsx's
    // `alongside` does.
    const page = `${SITE_ORIGIN}/data/roadmap?view=released`;
    const written = {
        release: urlAfterWrite(page, 'release', release.id, { tab: data.id })!,
        filter: urlAfterWrite(page, 'filter', category, { tab: data.id })!,
    };
    const reordered = [ROADMAP.tracks[1]!, data, ...ROADMAP.tracks.slice(2)].map((t) => t.id);

    for (const url of Object.values(written)) {
        assert.equal(trackOf(url.searchParams.get('tab'), reordered), data.id, url.href);
    }

    assert.equal(
        findRelease(ROADMAP, written.release.searchParams.get('release'))?.track.id,
        data.id,
    );
    assert.ok(data.categories.some((c) => c.id === written.filter.searchParams.get('filter')));
});

test('the twin query keeps known categories and refuses an unknown track', () => {
    const query = (search: string) => releasedQuery(new URLSearchParams(search), ROADMAP);

    assert.deepEqual(query(''), { track: null, filter: [] });
    assert.deepEqual(query('tab=data&filter=climate,nowhere,charts'), {
        track: 'data',
        filter: ['climate'],
    });
    assert.equal(query('tab=nowhere'), null);
});

/** Each `##` track and the `###` entries under it, with each entry's facts. */
const outline = (markdown: string) =>
    markdown
        .split(/^## /m)
        .slice(1)
        .map((section) => ({
            track: section.split('\n')[0],
            entries: section
                .split(/^### /m)
                .slice(1)
                .map((entry) => ({
                    title: entry.split('\n')[0],
                    released: entry.match(/^- Released: (.+)$/m)?.[1],
                    link: entry.match(/^- Link: (.+)$/m)?.[1],
                })),
        }));

test('the twin lists every track in tab order, releases newest first, each with its permalink', () => {
    const sections = outline(releasedMarkdown(ROADMAP, { track: null, filter: [] }));

    assert.deepEqual(
        sections.map((s) => s.track),
        ROADMAP.tracks.map((t) => t.label),
    );

    for (const [index, section] of sections.entries()) {
        const track = ROADMAP.tracks[index]!;
        const released = track.entries.filter((e) => e.status === 'released');
        const dates = section.entries.map((e) => e.released!);

        assert.equal(section.entries.length, released.length);
        assert.deepEqual(dates, [...dates].sort().reverse());

        for (const entry of section.entries) {
            const id = new URL(entry.link!).searchParams.get('release');

            assert.equal(findRelease(ROADMAP, id)?.entry.title, entry.title);
            assert.equal(entry.link, SITE_ORIGIN + releaseHref(track.id, id!));
        }
    }
});

test('the twin narrows to the track and categories of its query', () => {
    const [section, ...rest] = outline(
        releasedMarkdown(ROADMAP, { track: 'data', filter: ['climate'] }),
    );
    const climate = ROADMAP.tracks[0]!.entries.filter(
        (e) => e.status === 'released' && e.categories?.includes('climate'),
    );

    assert.equal(rest.length, 0);
    assert.deepEqual(
        section!.entries.map((e) => e.title).sort(),
        climate.map((e) => e.title).sort(),
    );
});
