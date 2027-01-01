/** The pages that answer 200 to anyone and leave indexing on. The noindex routes (lib/crawl.ts) are
 *  left out. */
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
    docsUrls: readonly string[];
    sourceIds: readonly string[];
    // Null while `LIBRARY_ENABLED` is off, which leaves /library out too.
    librarySlugs: readonly string[] | null;
}): string[] => [
    ...STATIC_PATHS,
    ...docsUrls,
    ...sourceIds.map(sourcePath),
    ...(librarySlugs ? ['/library', ...librarySlugs.map((slug) => `/library/${slug}`)] : []),
];
