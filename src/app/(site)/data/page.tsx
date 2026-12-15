import type { Metadata } from 'next';

import DataSearch from '@/components/organisms/DataSearch/DataSearch';
import DataSearchV2 from '@/components/organisms/DataSearch/DataSearchV2';
import { getSession } from '@/lib/auth/session';
import { dataPageMetadata } from '@/lib/crawl';
import { loadSearchCatalogue } from '@/lib/search/catalogueLoader';
import { searchV2Enabled } from '@/lib/search/searchV2Setting';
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

// The catalogue comes from the server, so the idle chips, the stat tiles and
// the starting point render with no search call. DataSearch has no Suspense
// boundary: the route is dynamic, so useSearchParams reads the URL during
// the server render and the first HTML holds the whole view. The session
// read tells DataSearch whether a move to Studio spends a guest prompt, and
// a read that fails renders the page for a guest. V2_SEARCH_ENABLED
// (searchV2Enabled) renders the v2 answer's container in DataSearch's place,
// links included: DataSearchV2 opens a share (`share`), a version link
// (`spec`, with `v`) and an edited search's permalink (`s`) on the `/v2`
// version path (src/lib/search/v2/versionOpen).

const DataPage = async () => {
    const [catalogue, guest] = await Promise.all([
        loadSearchCatalogue(),
        visitorIsGuest(getSession),
    ]);

    const Search = searchV2Enabled() ? DataSearchV2 : DataSearch;

    return (
        <main>
            <Search
                catalogue={catalogue}
                guest={guest}
                studioRouting={studioRoutingEnabled()}
                versions={versionsEnabled()}
            />
        </main>
    );
};

export default DataPage;
