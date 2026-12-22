import type { Metadata } from 'next';

import About from '@/components/organisms/About/About';
import { loadPageCopy, loadSiteCopy, siteCard } from '@/lib/cms/loader';
import { pageOpenGraph, SITE_NAME } from '@/lib/site';

// Next replaces a segment's `openGraph` whole, so pageOpenGraph restates the
// site's name and card beside the page's description, as on the home page.
export const generateMetadata = (): Metadata => {
    const { title, description } = loadSiteCopy().about.seo;

    return {
        title,
        description,
        openGraph: {
            ...pageOpenGraph({ title: SITE_NAME, description, image: siteCard('about') }),
            type: 'website',
        },
    };
};

const AboutPage = async () => (
    <main>
        <About copy={(await loadPageCopy()).about} />
    </main>
);

export default AboutPage;
