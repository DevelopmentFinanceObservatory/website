import BuildTools from '@/components/organisms/BuildTools/BuildTools';
import CreateCanvas from '@/components/organisms/CreateCanvas/CreateCanvas';
import DownloadDataset from '@/components/organisms/DownloadDataset/DownloadDataset';
import Hero from '@/components/organisms/Hero/Hero';
import { loadSearchCatalogue } from '@/lib/search/catalogueLoader';

// A build the API cannot answer renders without counts, and the next revalidation fills them in.
export const revalidate = 300;

const Home = async () => {
    const catalogue = await loadSearchCatalogue();

    return (
        <main>
            <Hero
                lines={['Development Finance', 'Data. Simplified.']}
                phoneLines={['Development', 'Finance Data.', 'Simplified.']}
                scrollLabel="Get Started"
                scrollHref="#content"
                description="The DFO integrates data on aid, debt, climate and health finance, domestic budgets, and remittances into a single open platform, where every number is traceable to its source."
                credit={{
                    label: 'Built on Data Commons by Google',
                    href: 'https://datacommons.org',
                }}
            />
            <CreateCanvas />
            <DownloadDataset catalogue={catalogue} />
            <BuildTools />
            {/* BuiltWith is left out until there is real work to show. */}
        </main>
    );
};

export default Home;
