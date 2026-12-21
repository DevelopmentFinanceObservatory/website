import type { Metadata } from 'next';
import { Suspense } from 'react';

import Sources from '@/components/organisms/Sources/Sources';
import { loadPageCopy, loadSiteCopy, siteCard } from '@/lib/cms/loader';
import { pageOpenGraph, SITE_NAME } from '@/lib/site';
import { loadSources } from '@/lib/sources/graph';

// Next replaces a segment's `openGraph` whole, so pageOpenGraph restates the
// site's name and card beside the page's description, as on the home page.
export const generateMetadata = (): Metadata => {
    const { title, description } = loadSiteCopy().sourcesPage.seo;

    return {
        title,
        description,
        openGraph: {
            ...pageOpenGraph({ title: SITE_NAME, description, image: siteCard('sources') }),
            type: 'website',
        },
    };
};

// Rendered per request, so `next build` (CI, the Docker image) does not
// depend on the API answering. The catalogue fetch has an hour-long
// revalidate, so the graph is read at most hourly however many requests
// arrive, and only a 200 answer enters that cache.
export const dynamic = 'force-dynamic';

// The cards come from one cached catalogue read on the server, so a visitor
// makes no graph calls.
// Suspense: the filters read the URL (useSearchParams).
const SourcesPage = async () => {
    const sources = await loadSources();
    const { title, lead } = (await loadPageCopy()).sourcesPage;

    return (
        <main>
            <Suspense fallback={null}>
                <Sources sources={sources} intro={{ title, lead }} />
            </Suspense>
        </main>
    );
};

export default SourcesPage;
