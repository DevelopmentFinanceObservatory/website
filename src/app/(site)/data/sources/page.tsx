import type { Metadata } from 'next';
import { Suspense } from 'react';

import Sources from '@/components/organisms/Sources/Sources';
import { loadSources } from '@/lib/sources/graph';

export const metadata: Metadata = {
    title: 'Sources — DFO',
    description:
        'Where the DFO data comes from, how it was processed, and what to know before using it.',
};

// Per request, so `next build` does not depend on the API. The read is cached for an hour, and only
// a 200 enters that cache.
export const dynamic = 'force-dynamic';

// Suspense: the filters read the URL (useSearchParams).
const SourcesPage = async () => {
    const sources = await loadSources();

    return (
        <main>
            <Suspense fallback={null}>
                <Sources sources={sources} />
            </Suspense>
        </main>
    );
};

export default SourcesPage;
