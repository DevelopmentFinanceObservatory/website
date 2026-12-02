import type { Metadata } from 'next';

import BuildTools from '@/components/organisms/BuildTools/BuildTools';
import CreateCanvas from '@/components/organisms/CreateCanvas/CreateCanvas';
import DownloadDataset from '@/components/organisms/DownloadDataset/DownloadDataset';
import Hero from '@/components/organisms/Hero/Hero';
import { loadSiteCopy } from '@/lib/cms/loader';
import { loadSearchCatalogue } from '@/lib/search/catalogueLoader';
import { pageOpenGraph, SITE_NAME } from '@/lib/site';

// Static between reads. The catalogue is read at most every five minutes and
// the site's copy every minute (loadSiteCopy), and the shorter period wins,
// so the page is rebuilt at most once a minute. A build the API cannot answer
// renders without counts (loadSearchCatalogue returns null), and the next
// revalidation fills them in.
export const revalidate = 300;

// The home page's title and description come from the CMS. Next replaces a
// segment's `openGraph` whole, so pageOpenGraph restates the site's name and
// card beside the page's description.
export const generateMetadata = async (): Promise<Metadata> => {
    const { title, description } = (await loadSiteCopy()).home.seo;

    return {
        title,
        description,
        openGraph: { ...pageOpenGraph({ title: SITE_NAME, description }), type: 'website' },
    };
};

const Home = async () => {
    const [catalogue, copy] = await Promise.all([loadSearchCatalogue(), loadSiteCopy()]);
    const { hero } = copy.home;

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
            <DownloadDataset catalogue={catalogue} />
            <BuildTools />
            {/* "Get inspired by what others are building" is out until there
                is real work to show: the component stays in
                components/organisms/BuiltWith, ready to mount again. */}
        </main>
    );
};

export default Home;
