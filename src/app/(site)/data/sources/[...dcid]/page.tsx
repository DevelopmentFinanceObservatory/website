import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';

import JsonLd from '@/components/atoms/JsonLd/JsonLd';
import SourceDetail from '@/components/organisms/Sources/SourceDetail';
import { sourceDataset } from '@/lib/sources/dataset';
import { loadDatasetRef, loadSourceDoc } from '@/lib/sources/graph';
import { sourcePath } from '@/lib/sources/url';

// A source is addressed by its dcid, which carries slashes
// (`dc/d/WorldBank_WorldDevelopmentIndicators`), so the segment is a
// catch-all and the id is the joined path.
type SourcePageProps = { params: Promise<{ dcid: string[] }> };

// Rendered per request, so a graph failure throws inside the route's error
// boundary (../error.tsx) and answers 500 with the site chrome. A cached
// render that throws would answer a bare 500. Each read is cached for an hour
// (lib/sources/graph.ts), so the graph is read at most hourly per source. A
// dcid the graph does not hold as a source renders the 404 page.
export const dynamic = 'force-dynamic';

export const generateMetadata = async ({ params }: SourcePageProps): Promise<Metadata> => {
    const { dcid } = await params;
    const ref = dcid.join('/');
    const [doc, datasetRef] = await Promise.all([loadSourceDoc(ref), loadDatasetRef(ref)]);
    const name = doc?.details.name_of_source;

    return {
        title: name ? `${name} — Sources — DFO` : 'Sources — DFO',
        // A Provenance's address and its Dataset's show the same document.
        ...(doc && datasetRef && { alternates: { canonical: sourcePath(datasetRef) } }),
    };
};

const SourcePage = async ({ params }: SourcePageProps) => {
    const { dcid } = await params;
    const ref = dcid.join('/');
    const [doc, datasetRef] = await Promise.all([loadSourceDoc(ref), loadDatasetRef(ref)]);

    if (!doc) {
        notFound();
    }

    const dataset = sourceDataset(datasetRef ?? ref, doc);

    return (
        <main>
            {dataset && <JsonLd data={dataset} />}
            {/* Suspense: the tabs read the URL (useSearchParams) on a static page. */}
            <Suspense fallback={null}>
                <SourceDetail dcid={ref} doc={doc} now={new Date().toISOString()} />
            </Suspense>
        </main>
    );
};

export default SourcePage;
