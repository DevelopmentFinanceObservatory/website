import type { Metadata } from 'next';

import DataSearch from '@/components/organisms/DataSearch/DataSearch';
import DataSearchV2 from '@/components/organisms/DataSearch/DataSearchV2';
import { getSession } from '@/lib/auth/session';
import { dataPageMetadata } from '@/lib/crawl';
import { loadSearchCatalogue } from '@/lib/search/catalogueLoader';
import { searchV2Enabled } from '@/lib/search/searchV2Setting';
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

// The catalogue comes from the server, so the idle chips, the stat tiles and
// the starting point render with no search call. DataSearch has no Suspense
// boundary: the route is dynamic, so useSearchParams reads the URL during
// the server render and the first HTML holds the whole view. The session
// read tells DataSearch whether a move to Studio spends a guest prompt, and
// a read that fails renders the page for a guest. V2_SEARCH_ENABLED
// (searchV2Enabled) renders the v2 answer's container in DataSearch's place,
// except for the links only DataSearch opens: a share (`share`), a version
// link (`spec`, with `v`) and an edited search's permalink (`s`).
const V1_LINK_PARAMS = ['share', 'spec', 's'];

const DataPage = async ({ searchParams }: DataPageProps) => {
    const [catalogue, guest, params] = await Promise.all([
        loadSearchCatalogue(),
        visitorIsGuest(getSession),
        searchParams,
    ]);

    const v1Link = V1_LINK_PARAMS.some((name) => params[name] !== undefined);
    const Search = searchV2Enabled() && !v1Link ? DataSearchV2 : DataSearch;

    return (
        <main>
            <Search
                catalogue={catalogue}
                guest={guest}
                studioRouting={studioRoutingEnabled()}
                studioSeed={studioSeedEnabled()}
                versions={versionsEnabled()}
            />
        </main>
    );
};

export default DataPage;
