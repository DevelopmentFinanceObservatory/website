import type { MetadataRoute } from 'next';

import { SITE_ORIGIN } from '../lib/site.ts';

/**
 * A page that should stay out of search results says `noindex`, which a crawler can only read on a
 * page it may fetch, and a blocked URL can still be indexed from links. So only routes for programs
 * are blocked. A share's download can start a dataset build.
 */
const robots = (): MetadataRoute.Robots => ({
    rules: [
        {
            userAgent: '*',
            allow: ['/', '/openapi.json'],
            disallow: ['/api/', '/codes/', '/mcp', '/s/*/download'],
        },
    ],
    sitemap: `${SITE_ORIGIN}/sitemap.xml`,
});

export default robots;
