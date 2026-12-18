'use client';

import { useEffect, useMemo, useRef, useState } from 'react';

import CopyMarkdownButton from './CopyMarkdownButton';
import ReleaseModal from './ReleaseModal';
import ReleaseTimeline from './ReleaseTimeline';
import RequestBox from './RequestBox';
import styles from './Roadmap.module.scss';
import { roadmapView, type ReleaseEntry, type RoadmapArea, type RoadmapGroup } from './roadmapData';
import UpcomingStages from './UpcomingStages';

import FilterChips from '@/components/molecules/FilterChips/FilterChips';
import HeroTabs from '@/components/molecules/HeroTabs/HeroTabs';
import PageFade from '@/components/molecules/PageFade/PageFade';
import PageHero from '@/components/molecules/PageHero/PageHero';
import SegmentedTabs from '@/components/molecules/SegmentedTabs/SegmentedTabs';
import { usePendingScroll } from '@/hooks/usePendingScroll';
import { revealIndex, useReveal } from '@/hooks/useReveal';
import { useUrlParam } from '@/hooks/useUrlParam';
import type { RoadmapCopy } from '@/lib/cms/content';
import type { RoadmapData } from '@/lib/roadmap/corpusRoadmap';
import { releasedMarkdown, trackOf } from '@/lib/roadmap/released';

type View = 'upcoming' | 'released';

const VIEWS = [
    { id: 'upcoming', label: 'Upcoming' },
    { id: 'released', label: 'Released' },
] as const;

const parseView = (raw: string | null): View => (raw === 'released' ? 'released' : 'upcoming');

/**
 * Data → Roadmap: what's in the graph and what's on the horizon. The dark
 * hero (title, lead, the area tabs Data / Platform / AI Tools) over the map,
 * then on the light ground: the Upcoming / Released toggle and the group
 * filters, and either the staged sections or the release timeline (a card
 * opens the release panel, and its category chips filter the view).
 * Everything lives in the URL:
 * ?tab=platform&view=released&filter=debt,climate&release=<id>, so each
 * release has a permalink (src/lib/roadmap/released.ts) and the Released
 * view copies as its Markdown twin, built from the roadmap this page
 * rendered. Content: the roadmap of the docs corpus version the site serves
 * (see roadmapData).
 */
const Roadmap = ({
    roadmap,
    copy,
}: {
    roadmap: RoadmapData;
    // The heading, the sentence under it, and the request form's words, from
    // the CMS (`roadmapPage`).
    copy: Pick<RoadmapCopy, 'title' | 'lead' | 'request'>;
}) => {
    const content = useMemo(() => roadmapView(roadmap), [roadmap]);
    const { areas, groupsByArea, upcoming: allUpcoming, releases: allReleases } = content;
    const areaIds = areas.map((a) => a.id);
    const groupIds = new Set<string>(
        Object.values(groupsByArea).flatMap((groups) => groups.map((g) => g.id)),
    );
    const firstArea = areas[0]?.id ?? '';
    const parseArea = (raw: string | null): RoadmapArea => trackOf(raw, areaIds);
    const parseFilter = (raw: string | null): RoadmapGroup[] =>
        (raw ?? '').split(',').filter((id): id is RoadmapGroup => groupIds.has(id));
    const parseRelease = (raw: string | null): ReleaseEntry | null =>
        allReleases.find((r) => r.id === raw) ?? null;

    const sectionRef = useReveal<HTMLElement>();
    const [area, setArea] = useUrlParam<RoadmapArea>('tab', parseArea, (a) =>
        a === firstArea ? null : a,
    );
    // Every other write names the track in the same history update, so a URL
    // the page writes keeps its track when the corpus reorders the tracks.
    const withTrack = { alongside: { tab: area } };
    const [view, setView] = useUrlParam<View>(
        'view',
        parseView,
        (v) => (v === 'upcoming' ? null : v),
        withTrack,
    );
    const [filter, setSelected] = useUrlParam<RoadmapGroup[]>(
        'filter',
        parseFilter,
        (s) => (s.length ? s.join(',') : null),
        withTrack,
    );
    // The categories the URL names that this track declares: the filter the
    // list, the chips and the copied Markdown all apply.
    const trackGroups = groupsByArea[area] ?? [];
    const selected = filter.filter((id) => trackGroups.some((group) => group.id === id));
    const [release, setRelease] = useUrlParam<ReleaseEntry | null>(
        'release',
        parseRelease,
        (r) => r?.id ?? null,
        withTrack,
    );
    // The panel keeps its release while it slides out, so `open` is separate.
    const [releaseOpen, setReleaseOpen] = useState(() => release !== null);
    // An area tab or the Upcoming/Released switch brings the body into view.
    const bodyRef = useRef<HTMLDivElement>(null);
    const selectedKey = selected.join(',');
    const scrollToBody = usePendingScroll(bodyRef, [area, view, selectedKey]);
    // A card's chip remounts the list it sits in, so once the filtered list
    // renders, focus moves to the filter chip it selected.
    const controlsRef = useRef<HTMLDivElement>(null);
    const focusChip = useRef(false);

    useEffect(() => {
        if (!focusChip.current) {
            return;
        }

        focusChip.current = false;
        controlsRef.current
            ?.querySelector<HTMLButtonElement>('button[aria-pressed="true"]')
            ?.focus({ preventScroll: true });
    }, [selectedKey]);
    const switchArea = (next: RoadmapArea) => {
        scrollToBody();
        setArea(next);
    };
    const switchView = (next: View) => {
        scrollToBody();
        setView(next);
    };
    // A card's category chip: the Released view of this track, filtered to it.
    const filterTo = (group: RoadmapGroup) => {
        // An unchanged filter renders nothing new, so it requests no scroll
        // and the chip keeps its focus.
        if (selected.length !== 1 || selected[0] !== group) {
            scrollToBody();
            focusChip.current = true;
        }

        setSelected([group]);
    };

    const openRelease = (entry: ReleaseEntry) => {
        setRelease(entry);
        setReleaseOpen(true);
    };

    const closeRelease = () => {
        setReleaseOpen(false);
        setRelease(null);
    };

    // The pool behind the filters: this area, this view.
    const inArea = (view === 'upcoming' ? allUpcoming : allReleases).filter(
        (entry) => entry.area === area,
    );
    // An entry can sit under several categories: it counts, and matches, under each.
    const counts = inArea.reduce<Partial<Record<RoadmapGroup, number>>>((acc, entry) => {
        for (const group of entry.groups) {
            acc[group] = (acc[group] ?? 0) + 1;
        }

        return acc;
    }, {});
    const matches = (groups: RoadmapGroup[]) =>
        selected.length === 0 || groups.some((group) => selected.includes(group));
    const upcoming = allUpcoming.filter((e) => e.area === area && matches(e.groups));
    const released = allReleases
        .filter((e) => e.area === area && matches(e.groups))
        .sort((a, b) => b.date.localeCompare(a.date));
    const listKey = `${area}:${view}:${selectedKey || 'all'}`;

    return (
        <section ref={sectionRef} className={styles.section}>
            <PageHero tone="dark" boxFlush boxMinHeight={225}>
                <h1 className={styles.title} data-reveal="text">
                    {copy.title}
                </h1>
                <p className={styles.lead} data-reveal="text" style={revealIndex(1)}>
                    {copy.lead}
                </p>
                <div className={styles.tabs} data-reveal style={revealIndex(2)}>
                    {/* From the design: "Data" + rem(120) of air spans exactly the
                        rem(160) tongue, so the next tab starts where it ends. */}
                    <HeroTabs
                        tabs={areas}
                        value={area}
                        onChange={switchArea}
                        air={120}
                        tongue={{ width: 160, height: 18 }}
                        gap={8}
                    />
                </div>
            </PageHero>

            <div ref={bodyRef} className={styles.body}>
                <div ref={controlsRef} className={styles.controls}>
                    <SegmentedTabs
                        tabs={VIEWS}
                        value={view}
                        onChange={(id) => switchView(id as View)}
                    />
                    <FilterChips
                        groups={trackGroups}
                        counts={counts}
                        selected={selected}
                        onChange={setSelected}
                        allTone="dark"
                        gap="tight"
                        className={styles.filters}
                    />
                </div>

                {view === 'upcoming' && (
                    <div key={listKey}>
                        <RequestBox area={area} words={copy.request} />
                        <UpcomingStages entries={upcoming} />
                    </div>
                )}

                {view === 'released' && (
                    <div key={listKey}>
                        <div className={styles.releasedActions}>
                            <CopyMarkdownButton
                                markdown={() =>
                                    releasedMarkdown(roadmap, { track: area, filter: selected })
                                }
                            />
                        </div>
                        <ReleaseTimeline
                            releases={released}
                            groups={trackGroups}
                            onOpen={openRelease}
                            onFilter={filterTo}
                        />
                    </div>
                )}
            </div>

            <PageFade />

            <ReleaseModal
                release={release}
                open={releaseOpen}
                onOpenChange={(next) => (next ? setReleaseOpen(true) : closeRelease())}
            />
        </section>
    );
};

export default Roadmap;
