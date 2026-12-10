import type { CSSProperties } from 'react';

import styles from './Roadmap.module.scss';
import type { ReleaseEntry, RoadmapGroup, RoadmapGroupChip } from './roadmapData';

import EntryCard from '@/components/molecules/EntryCard/EntryCard';
import Timeline from '@/components/molecules/Timeline/Timeline';
import { categoryHref, releaseHref } from '@/lib/roadmap/released';
import { opensElsewhere } from '@/utils/opensElsewhere';

// "June 12, 2026" from an ISO date (UTC both ways, so no off-by-one-day).
export const formatReleaseDate = (iso: string): string =>
    new Date(iso).toLocaleDateString('en-US', {
        month: 'long',
        day: 'numeric',
        year: 'numeric',
        timeZone: 'UTC',
    });

type ReleaseTimelineProps = {
    releases: ReleaseEntry[];
    // The track's categories, for the chips under each card.
    groups: RoadmapGroupChip[];
    onOpen: (release: ReleaseEntry) => void;
    onFilter: (group: RoadmapGroup) => void;
};

// The released items, newest first, grouped by year. Each card links to its
// release's permalink and opens the release panel in place; its category
// chips link to the Released view filtered to that category.
const ReleaseTimeline = ({ releases, groups, onOpen, onFilter }: ReleaseTimelineProps) => {
    if (releases.length === 0) {
        return <p className={styles.empty}>No releases here yet.</p>;
    }

    const chipOf = new Map(groups.map((group) => [group.id, group]));

    return (
        <Timeline
            yearRows
            items={releases.map((entry) => {
                const chips = entry.groups.flatMap((id) => chipOf.get(id) ?? []);

                return {
                    key: entry.id,
                    date: formatReleaseDate(entry.date),
                    year: entry.date.slice(0, 4),
                    children: (
                        <EntryCard
                            title={entry.title}
                            href={releaseHref(entry.area, entry.id)}
                            onClick={() => onOpen(entry)}
                            footer={
                                chips.length > 0 && (
                                    <ul className={styles.tags} aria-label="Categories">
                                        {chips.map((chip) => (
                                            <li key={chip.id}>
                                                <a
                                                    href={categoryHref(entry.area, chip.id)}
                                                    className={styles.tag}
                                                    style={
                                                        { '--chip': chip.color } as CSSProperties
                                                    }
                                                    onClick={(event) => {
                                                        if (!opensElsewhere(event)) {
                                                            event.preventDefault();
                                                            onFilter(chip.id);
                                                        }
                                                    }}
                                                >
                                                    {chip.label}
                                                </a>
                                            </li>
                                        ))}
                                    </ul>
                                )
                            }
                        >
                            {entry.text}
                        </EntryCard>
                    ),
                };
            })}
        />
    );
};

export default ReleaseTimeline;
