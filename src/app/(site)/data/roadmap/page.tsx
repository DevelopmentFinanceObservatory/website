import type { Metadata } from 'next';

import Roadmap from '@/components/organisms/Roadmap/Roadmap';
import { roadmapView } from '@/components/organisms/Roadmap/roadmapData';
import { servedRoadmap } from '@/lib/roadmap/source';

export const metadata: Metadata = {
    title: 'Roadmap — DFO',
    description: 'What is available in the graph and what is currently on the horizon.',
};

// Rendered per request from the roadmap of the live docs corpus version.
export const dynamic = 'force-dynamic';

const RoadmapPage = async () => (
    <main>
        <Roadmap view={roadmapView(await servedRoadmap())} />
    </main>
);

export default RoadmapPage;
