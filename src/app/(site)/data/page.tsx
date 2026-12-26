import type { Metadata } from 'next';

import DataSearchV2 from '@/components/organisms/DataSearch/DataSearchV2';
import { GraphInfoProvider } from '@/components/organisms/DataSearch/GraphInfo';
import { getSession } from '@/lib/auth/session';
import { dataPageMetadata } from '@/lib/crawl';
import { graphV2Enabled } from '@/lib/graph/v2Paths';
import { loadSearchCatalogue } from '@/lib/search/catalogueLoader';
import { studioSeedEnabled } from '@/lib/search/studioSeedSetting';
import { studioRoutingEnabled } from '@/lib/search/studioRoutingSetting';
import { versionsEnabled } from '@/lib/search/versionsSetting';
import { visitorIsGuest } from '@/lib/search/studioRoute';

// Rendered per request, so `next build` does not depend on the API
// answering. The catalogue read revalidates every five minutes, so the API
// sees at most one read per period however many requests arrive.
export const dynamic = 'force-dynamic';

type DataPageProps = { searchParams: Promise<Record<string, string | string[] | undefined>> };

// Version links and search shares are unlisted (dataPageMetadata).
export const generateMetadata = async ({ searchParams }: DataPageProps): Promise<Metadata> =>
    dataPageMetadata(await searchParams);

const DataPage = async () => {
    const [catalogue, guest] = await Promise.all([
        loadSearchCatalogue(),
        visitorIsGuest(getSession),
    ]);
    const search = (
        <DataSearchV2
            catalogue={catalogue}
            guest={guest}
            studioRouting={studioRoutingEnabled()}
            studioSeed={studioSeedEnabled()}
            versions={versionsEnabled()}
        />
    );

    return (
        <main>
            {graphV2Enabled() ? <GraphInfoProvider v2>{search}</GraphInfoProvider> : search}
        </main>
    );
};

export default DataPage;
