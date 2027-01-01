import { Suspense } from 'react';

import GraphExplorer from '@/components/organisms/GraphExplorer/GraphExplorer';

/** The client organism reads the URL query, so it renders inside Suspense. */
const GraphExplorerPage = () => (
    <Suspense fallback={null}>
        <GraphExplorer />
    </Suspense>
);

export default GraphExplorerPage;
