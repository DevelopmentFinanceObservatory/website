import type { Metadata } from 'next';

import BuildTools from '@/components/organisms/BuildTools/BuildTools';
import CreateCanvas from '@/components/organisms/CreateCanvas/CreateCanvas';
import DownloadDataset from '@/components/organisms/DownloadDataset/DownloadDataset';
import Hero from '@/components/organisms/Hero/Hero';
import { loadPageCopy, loadSiteCopy, siteCard } from '@/lib/cms/loader';
import { loadSearchCatalogue } from '@/lib/search/catalogueLoader';
import { pageOpenGraph, SITE_NAME } from '@/lib/site';

// Static between renders, which the root layout's revalidate period makes
// at most once a minute. The catalogue is read at most every five minutes. A
// build the API cannot answer renders without counts (loadSearchCatalogue
// returns null), and the next render fills them in.

// The home page's title and description come from the CMS. Next replaces a
// segment's `openGraph` whole, so pageOpenGraph restates the site's name and
// card beside the page's description.
export const generateMetadata = (): Metadata => {
    const { title, description } = loadSiteCopy().home.seo;

    return {
        title,
        description,
        openGraph: {
            ...pageOpenGraph({ title: SITE_NAME, description, image: siteCard() }),
            type: 'website',
        },
    };
};

const Home = async () => {
    const catalogue = await loadSearchCatalogue();
    const { home, dataPage } = await loadPageCopy();
    const { hero } = home;

    return (
        <main>
            <Hero
                lines={hero.lines}
                phoneLines={hero.phoneLines}
                scrollLabel={hero.scrollLabel}
                scrollHref={hero.scrollHref}
                description={hero.description}
                credit={hero.credit}
            />
            <CreateCanvas />
            <DownloadDataset
                catalogue={catalogue}
                suggestions={dataPage.suggestions}
                stats={dataPage.stats}
            />
            <BuildTools />
            {/* "Get inspired by what others are building" is out until there
                is real work to show: the component stays in
                components/organisms/BuiltWith, ready to mount again. */}
        </main>
    );
};

export default Home;
