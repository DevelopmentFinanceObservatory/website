import type { Metadata } from 'next';

import Roadmap from '@/components/organisms/Roadmap/Roadmap';
import RoadmapUnavailable from '@/components/organisms/Roadmap/RoadmapUnavailable';
import {
    findRelease,
    RELEASED_MARKDOWN_PATH,
    releaseHref,
    ROADMAP_PATH,
} from '@/lib/roadmap/released';
import { servedRoadmap } from '@/lib/roadmap/source';
import { pageOpenGraph } from '@/lib/site';

const TITLE = 'Roadmap — DFO';
const DESCRIPTION = 'What is available in the graph and what is currently on the horizon.';

type RoadmapPageProps = { searchParams: Promise<Record<string, string | string[] | undefined>> };

// A release's permalink (`?release=<id>`) names that release in the title,
// the description and the link preview, with the permalink as canonical.
// Every other view of the page, a track or a filter, is canonical to the page.
// The unavailable state answers 200, so it asks search engines not to index it.
export const generateMetadata = async ({ searchParams }: RoadmapPageProps): Promise<Metadata> => {
    const { release } = await searchParams;
    const types = { 'text/markdown': RELEASED_MARKDOWN_PATH };
    const page: Metadata = {
        title: TITLE,
        description: DESCRIPTION,
        alternates: { canonical: ROADMAP_PATH, types },
    };
    // The page itself fails, and logs why, while no corpus loads.
    const roadmap = await servedRoadmap().catch(() => undefined);

    if (roadmap === null) {
        return { ...page, robots: { index: false } };
    }

    const found = typeof release === 'string' && roadmap && findRelease(roadmap, release);

    if (!roadmap || !found) {
        return page;
    }

    const title = `${found.entry.title} — Roadmap — DFO`;
    const description = found.entry.description;

    return {
        title,
        description,
        alternates: {
            canonical: releaseHref(found.track.id, found.entry.id),
            types,
        },
        openGraph: pageOpenGraph({ title, description }),
    };
};

// Rendered per request from the roadmap of the live docs corpus version.
export const dynamic = 'force-dynamic';

const RoadmapPage = async () => {
    const roadmap = await servedRoadmap();

    return <main>{roadmap ? <Roadmap roadmap={roadmap} /> : <RoadmapUnavailable />}</main>;
};

export default RoadmapPage;
