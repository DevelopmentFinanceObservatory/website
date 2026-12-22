import type { Metadata } from 'next';

import Publications from '@/components/organisms/Publications/Publications';
import { loadPageCopy, loadSiteCopy, siteCard } from '@/lib/cms/loader';
import { pageOpenGraph, SITE_NAME } from '@/lib/site';

// Next replaces a segment's `openGraph` whole, so pageOpenGraph restates the
// site's name and card beside the page's description, as on the home page.
export const generateMetadata = (): Metadata => {
    const { title, description } = loadSiteCopy().publicationsPage.seo;

    return {
        title,
        description,
        openGraph: {
            ...pageOpenGraph({ title: SITE_NAME, description, image: siteCard('publications') }),
            type: 'website',
        },
    };
};

const PublicationsPage = async () => {
    const { publicationsPage, publications } = await loadPageCopy();

    return (
        <main>
            <Publications page={publicationsPage} publications={publications} />
        </main>
    );
};

export default PublicationsPage;
