import type { Metadata } from 'next';
import { headers } from 'next/headers';

import DataSearch from '@/components/organisms/DataSearch/DataSearch';
import DataSearchV2 from '@/components/organisms/DataSearch/DataSearchV2';
import { GraphInfoProvider } from '@/components/organisms/DataSearch/GraphInfo';
import { getSession } from '@/lib/auth/session';
import { dataPageMetadata } from '@/lib/crawl';
import { graphV2Enabled } from '@/lib/graph/v2Paths';
import { loadSearchCatalogue } from '@/lib/search/catalogueLoader';
import { getSearchShare } from '@/lib/search/searchShare';
import { linkFormatOf, searchPageFor } from '@/lib/search/searchPage';
import { searchV2Enabled } from '@/lib/search/searchV2Setting';
import { studioSeedEnabled } from '@/lib/search/studioSeedSetting';
import { studioRoutingEnabled } from '@/lib/search/studioRoutingSetting';
import { versionsEnabled } from '@/lib/search/versionsSetting';
import { visitorIsGuest } from '@/lib/search/studioRoute';
import { studioGuestChallenge } from '@/lib/studio/guestAccess';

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
// except for a stored link, which opens on the page for the format it was
// stored in (searchPageFor): a share is read here for its format, and a read
// that fails leaves the choice to the switch.
const shareFormatOf = async (id: string | undefined): Promise<1 | 2 | null> => {
    if (!id) {
        return null;
    }

    const share = await getSearchShare(id).catch(() => null);

    return share ? (share.identityVersion ?? 1) : null;
};

const DataPage = async ({ searchParams }: DataPageProps) => {
    const params = await searchParams;
    const shareId = typeof params['share'] === 'string' ? params['share'] : undefined;
    const [catalogue, guest, shareFormat] = await Promise.all([
        loadSearchCatalogue(),
        visitorIsGuest(getSession),
        shareFormatOf(shareId),
    ]);

    const page = searchPageFor({
        searchV2: searchV2Enabled(),
        versions: versionsEnabled(),
        permalink: typeof params['s'] === 'string' && params['s'] !== '',
        shareFormat,
        linkFormat: linkFormatOf({
            get: (name) => {
                const value = params[name];

                return typeof value === 'string' ? value : (value?.[0] ?? null);
            },
            has: (name) => params[name] !== undefined,
        }),
    });
    const Search = page === 'v2' ? DataSearchV2 : DataSearch;
    const guestVerificationRequired =
        page !== 'v2' && guest && Boolean(studioGuestChallenge(await headers()));
    const search = (
        <Search
            catalogue={catalogue}
            guest={guest}
            studioRouting={studioRoutingEnabled()}
            studioSeed={studioSeedEnabled()}
            versions={versionsEnabled()}
            {...(guestVerificationRequired && { guestVerificationRequired: true })}
        />
    );

    return (
        <main>
            {graphV2Enabled() ? <GraphInfoProvider v2>{search}</GraphInfoProvider> : search}
        </main>
    );
};

export default DataPage;
