import type { Metadata, Viewport } from 'next';
import { draftMode } from 'next/headers';

import Analytics from '@/components/atoms/Analytics/Analytics';
import PageView from '@/components/atoms/PageView/PageView';
import DraftPreview from '@/components/organisms/DraftPreview/DraftPreview';
import { loadSiteCopy, siteCard } from '@/lib/cms/loader';
import { SITE_NAME, SITE_ORIGIN } from '@/lib/site';

import '@fontsource/outfit/300.css';
import '@fontsource/outfit/400.css';
import '@fontsource/outfit/500.css';
import '@fontsource/outfit/700.css';
import '@fontsource/outfit/800.css';
import '@fontsource/dm-mono/300.css';
import '@fontsource/dm-mono/400.css';
import '@fontsource/dm-mono/500.css';

import '@/styles/main.scss';

// Link previews need absolute image URLs, so the base is the production
// origin (lib/site.ts). Without it Next writes localhost. Pages that set no
// openGraph of their own, the 404 page included, inherit this card, the home
// page's, named here so its alternative text follows the copy. A page that
// sets no title or no description of its own takes the one in the CMS's site
// settings.
export const generateMetadata = (): Metadata => {
    const { title, description } = loadSiteCopy().seo;

    return {
        metadataBase: new URL(SITE_ORIGIN),
        title,
        description,
        openGraph: {
            type: 'website',
            siteName: SITE_NAME,
            title: SITE_NAME,
            description,
            images: siteCard(),
        },
        // X reads the Open Graph tags; this only picks its large-image layout.
        twitter: { card: 'summary_large_image' },
    };
};

// Every page renders again at most once a minute while it is visited, so the
// site's copy, which each process holds in memory (src/lib/cms/loader.ts),
// reaches a prerendered page within a minute of reaching the process.
export const revalidate = 60;

// Cover the phone's safe areas (the notch band, the home-indicator strip):
// the page paints under them and the fixed pieces (header, footer, Studio,
// drawers) pad by env(safe-area-inset-*) themselves.
export const viewport: Viewport = {
    width: 'device-width',
    initialScale: 1,
    viewportFit: 'cover',
    themeColor: '#f6f6e8',
};

// Draft mode, which the Studio's preview turns on (src/app/api/cms/preview),
// renders each page on each request. A prerender sees it off.
const RootLayout = async ({ children }: Readonly<{ children: React.ReactNode }>) => {
    const { isEnabled: previewing } = await draftMode();

    return (
        <html lang="en">
            <body className="page">
                <Analytics />
                <PageView />
                {children}
                {previewing && <DraftPreview />}
            </body>
        </html>
    );
};

export default RootLayout;
