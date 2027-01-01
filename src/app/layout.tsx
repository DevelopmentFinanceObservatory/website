import type { Metadata, Viewport } from 'next';

import Analytics from '@/components/atoms/Analytics/Analytics';
import PageView from '@/components/atoms/PageView/PageView';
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

const SITE_DESCRIPTION =
    'The Development Finance Observatory integrates aid, debt, climate and health finance, domestic budgets, and remittances into a single open platform, where every number is traceable to its source.';

// Without a base, Next writes localhost into the image URLs of link previews.
export const metadata: Metadata = {
    metadataBase: new URL(SITE_ORIGIN),
    title: 'DFO — Development Finance Observatory',
    description: SITE_DESCRIPTION,
    openGraph: {
        type: 'website',
        siteName: SITE_NAME,
        title: SITE_NAME,
        description: SITE_DESCRIPTION,
    },
    // X reads the Open Graph tags. This only picks its large-image layout.
    twitter: { card: 'summary_large_image' },
};

// The page paints under the phone's safe areas, and fixed pieces pad by env(safe-area-inset-*).
export const viewport: Viewport = {
    width: 'device-width',
    initialScale: 1,
    viewportFit: 'cover',
    themeColor: '#f6f6e8',
};

const RootLayout = ({ children }: Readonly<{ children: React.ReactNode }>) => {
    return (
        <html lang="en">
            <body className="page">
                <Analytics />
                <PageView />
                {children}
            </body>
        </html>
    );
};

export default RootLayout;
