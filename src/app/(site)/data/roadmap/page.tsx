import type { Metadata } from 'next';

import Roadmap from '@/components/organisms/Roadmap/Roadmap';
import { roadmapView } from '@/components/organisms/Roadmap/roadmapData';
import RoadmapUnavailable from '@/components/organisms/Roadmap/RoadmapUnavailable';
import { servedRoadmap } from '@/lib/roadmap/source';

const PAGE: Metadata = {
    title: 'Roadmap — DFO',
    description: 'What is available in the graph and what is currently on the horizon.',
};

// The unavailable state answers 200, so it asks search engines not to index it.
export const generateMetadata = async (): Promise<Metadata> =>
    (await servedRoadmap()) ? PAGE : { ...PAGE, robots: { index: false } };

// Rendered per request from the roadmap of the live docs corpus version.
export const dynamic = 'force-dynamic';

const RoadmapPage = async () => {
    const roadmap = await servedRoadmap();

    return (
        <main>{roadmap ? <Roadmap view={roadmapView(roadmap)} /> : <RoadmapUnavailable />}</main>
    );
};

export default RoadmapPage;
