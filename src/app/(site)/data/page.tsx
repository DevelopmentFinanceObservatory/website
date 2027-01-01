import type { Metadata } from 'next';

import DataSearchV2 from '@/components/organisms/DataSearch/DataSearchV2';
import { getSession } from '@/lib/auth/session';
import { dataPageMetadata } from '@/lib/crawl';
import { loadSearchCatalogue } from '@/lib/search/catalogueLoader';
import { studioRoutingEnabled } from '@/lib/search/studioRoutingSetting';
import { visitorIsGuest } from '@/lib/search/studioRoute';
import { guestPromptAllowance } from '@/lib/studio/promptAllowance';

// Per request, so `next build` does not depend on the API. The read is cached for five minutes.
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

    return (
        <main>
            <DataSearchV2
                catalogue={catalogue}
                guest={guest}
                guestPrompts={guestPromptAllowance()}
                studioRouting={studioRoutingEnabled()}
            />
        </main>
    );
};

export default DataPage;
