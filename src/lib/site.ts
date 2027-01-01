import type { Metadata } from 'next';

/** The production origin. Dev and production build the same metadata, link previews and sitemap, so
 *  no build-time variable sets it. */
export const SITE_ORIGIN = 'https://developmentfinance.org';

/** A hidden page reuses this, so its 404 shows nothing of the page. */
export const NOT_FOUND_METADATA: Metadata = { title: 'Page not found — DFO' };

export const SITE_NAME = 'Development Finance Observatory';

export const DFO_ORGANIZATION = {
    '@type': 'Organization',
    name: SITE_NAME,
    url: SITE_ORIGIN,
} as const;

// Unset on the website. The prototypes app sets it to the production origin, because next/link and
// the router would prefix its basePath, /prototypes, to a root-relative path.
const SITE_LINK_ORIGIN = process.env.NEXT_PUBLIC_SITE_LINK_ORIGIN ?? '';

/** False in the prototypes app, where `usePathname()` names a prototypes page and a site page is a
 *  full page load away. */
export const IS_SITE = SITE_LINK_ORIGIN === '';

export const siteHref = (path: string): string => SITE_LINK_ORIGIN + path;

export const CARD_SIZE = { width: 1200, height: 630 };
export const CARD_TYPE = 'image/png';

export type Card = { url: string; width: number; height: number; type: string; alt?: string };

export const SITE_CARD: Card = {
    url: '/opengraph-image',
    ...CARD_SIZE,
    type: CARD_TYPE,
    alt: 'Development Finance Observatory: Development Finance Data. Simplified.',
};

/** The Open Graph tags of a page that names itself. Next replaces a segment's `openGraph` whole, so
 *  a page that sets one would drop the root layout's site name and card. A route with an
 *  `opengraph-image` file passes null for `image`, since Next reads the file only when `openGraph`
 *  has no `images`. */
export const pageOpenGraph = ({
    title,
    description,
    image = SITE_CARD,
    url,
    publishedTime,
    authors,
}: {
    title: string;
    description?: string;
    image?: Card | null;
    url?: string;
    publishedTime?: string;
    authors?: string[];
}): NonNullable<Metadata['openGraph']> => ({
    type: 'article',
    siteName: SITE_NAME,
    title,
    ...(description !== undefined && { description }),
    ...(url !== undefined && { url }),
    ...(image && { images: image }),
    ...(publishedTime !== undefined && { publishedTime }),
    ...(authors !== undefined && { authors }),
});
