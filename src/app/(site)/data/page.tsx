import type { Metadata } from 'next';
import { headers } from 'next/headers';

import DataSearchV2 from '@/components/organisms/DataSearch/DataSearchV2';
import LegacySearchLink from '@/components/organisms/DataSearch/LegacySearchLink';
import { GraphInfoProvider } from '@/components/organisms/DataSearch/GraphInfo';
import { getSession } from '@/lib/auth/session';
import { SHARE_ID } from '@/lib/chat/apisShares';
import { COMPONENT_ID } from '@/lib/components/paths';
import { dataPageMetadata } from '@/lib/crawl';
import { graphV2Enabled } from '@/lib/graph/v2Paths';
import { loadSearchCatalogue } from '@/lib/search/catalogueLoader';
import { getSearchShare } from '@/lib/search/storedSearchShare';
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
    const url = new URLSearchParams();

    for (const [name, value] of Object.entries(params)) {
        for (const entry of typeof value === 'string' ? [value] : (value ?? [])) {
            url.append(name, entry);
        }
    }

    const v2 = searchV2Enabled();
    const page =
        shareId && (COMPONENT_ID.test(shareId) || (v2 && SHARE_ID.test(shareId)))
            ? 'v2'
            : searchPageFor({
                  searchV2: v2,
                  versions: versionsEnabled(),
                  permalink: url.has('s'),
                  shareFormat: await shareFormatOf(shareId),
                  linkFormat: linkFormatOf(url),
              });

    if (page === 'legacy') {
        const link = url.toString();
        const viewer = <LegacySearchLink key={link} link={link} />;

        return (
            <main>
                {graphV2Enabled() ? <GraphInfoProvider v2>{viewer}</GraphInfoProvider> : viewer}
            </main>
        );
    }

    const [catalogue, guest] = await Promise.all([
        loadSearchCatalogue(),
        visitorIsGuest(getSession),
    ]);
    const Search =
        page === 'v2'
            ? DataSearchV2
            : (await import('@/components/organisms/DataSearch/v1/DataSearch')).default;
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
