import type { Metadata } from 'next';

/**
 * The production origin. Dev and production build the same metadata, link
 * previews and sitemap, so no build-time variable sets it.
 */
export const SITE_ORIGIN = 'https://developmentfinance.org';

/** The metadata of the site's not-found page, which a hidden page reuses so its
 *  404 carries nothing of the page. */
export const NOT_FOUND_METADATA: Metadata = { title: 'Page not found — DFO' };

export const SITE_NAME = 'Development Finance Observatory';

/** The Observatory as a schema.org `Organization`, the creator and publisher
 *  of the data the site's structured data describes. */
export const DFO_ORGANIZATION = {
    '@type': 'Organization',
    name: SITE_NAME,
    url: SITE_ORIGIN,
} as const;

// The website leaves NEXT_PUBLIC_SITE_LINK_ORIGIN unset. The prototypes app
// (prototypes/next.config.ts) sets it to the production origin, because
// next/link and the router would prefix its basePath, /prototypes, to a
// root-relative path.
const SITE_LINK_ORIGIN = process.env.NEXT_PUBLIC_SITE_LINK_ORIGIN ?? '';

/**
 * Whether this build is the website itself. False in the prototypes app,
 * where usePathname() names a prototypes page, so no site menu entry is
 * current there, and a site page is a full page load away.
 */
export const IS_SITE = SITE_LINK_ORIGIN === '';

/**
 * A link to a page of the main site: the path unchanged on the website, the
 * absolute URL in the prototypes app.
 */
export const siteHref = (path: string): string => SITE_LINK_ORIGIN + path;

/** The size and type of every link-preview card the site draws. */
export const CARD_SIZE = { width: 1200, height: 630 };
export const CARD_TYPE = 'image/png';

export type Card = { url: string; width: number; height: number; type: string; alt?: string };

/** The site's own card, under the home page's headline, served by
 *  app/page-card/[page]. Its alternative text follows the copy, so pages take
 *  the card from `siteCard` in src/lib/cms/loader.ts. */
export const SITE_CARD: Card = { url: '/page-card/home', ...CARD_SIZE, type: CARD_TYPE };

/**
 * The Open Graph tags of a page that names itself. Next replaces a
 * segment's `openGraph` whole, so a page that sets one would drop the root
 * layout's site name and card; these keep the site name and show `image`,
 * the site's card (`siteCard` in src/lib/cms/loader.ts) unless the page
 * names another. A route with an `opengraph-image` file of its own passes
 * null, since Next reads the file only when the page's `openGraph` has no
 * `images`.
 */
export const pageOpenGraph = ({
    title,
    description,
    image,
    url,
    publishedTime,
    authors,
}: {
    title: string;
    /** Left out when undefined, so the page never borrows the site's. */
    description?: string;
    image: Card | null;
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
