/**
 * The pages the sitemap lists: those that answer 200 to anyone and leave
 * indexing on. The noindex routes (lib/crawl.ts) are left out. Paths follow
 * the app directory's routes.
 */
import { sourcePath } from './sources/url.ts';

const STATIC_PATHS = [
    '/',
    '/about',
    '/about/publications',
    '/ai-policy',
    '/data',
    '/data/roadmap',
    '/data/sources',
];

export const sitemapPaths = ({
    docsUrls,
    sourceIds,
    librarySlugs,
}: {
    // The served corpus's page URLs, /docs included.
    docsUrls: readonly string[];
    // Source dcids, slashes and all.
    sourceIds: readonly string[];
    // The artifacts' slugs, or null while LIBRARY_ENABLED is off, which
    // leaves /library out too.
    librarySlugs: readonly string[] | null;
}): string[] => [
    ...STATIC_PATHS,
    ...docsUrls,
    ...sourceIds.map(sourcePath),
    ...(librarySlugs ? ['/library', ...librarySlugs.map((slug) => `/library/${slug}`)] : []),
];
