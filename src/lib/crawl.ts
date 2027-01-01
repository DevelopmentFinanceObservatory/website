/**
 * A crawler reads `noindex` only on a URL robots.txt lets it fetch, so these routes stay open to
 * crawlers and say `noindex` themselves. next.config.ts and `node --test` load this module, so it
 * imports only lib/site.ts.
 */
import type { Metadata } from 'next';

import { pageOpenGraph } from './site.ts';

/**
 * Share and embed links are unlisted by design, the Studio, history and sign-in pages are personal,
 * and the Graph Explorer is for signed-in team accounts.
 */
export const NOINDEX_ROUTES = [
    '/s',
    '/embed',
    '/studio',
    '/history',
    '/login',
    '/register',
    '/graph-explorer',
];

export const NOINDEX_HEADER = { key: 'X-Robots-Tag', value: 'noindex, nofollow' };

/**
 * The header covers redirects, error pages and pages whose metadata streams into `<body>`.
 * src/proxy.ts sends it for /data, which decides per URL.
 */
export const noindexHeaders = () =>
    NOINDEX_ROUTES.map((route) => ({ source: `${route}/:path*`, headers: [NOINDEX_HEADER] }));

const NOINDEX: Metadata['robots'] = { index: false, follow: false };

type DataPageQuery = Record<string, string | string[] | undefined>;

export const dataPageRobots = (query: DataPageQuery): Metadata['robots'] =>
    query.spec === undefined && query.share === undefined ? undefined : NOINDEX;

const DATA_TITLE = 'Data — DFO';

const DATA_DESCRIPTION =
    'Search aid, debt, climate and health finance data in plain language, and trace every number to its source.';

export const dataPageMetadata = (query: DataPageQuery): Metadata => {
    const robots = dataPageRobots(query);

    return {
        title: DATA_TITLE,
        description: DATA_DESCRIPTION,
        openGraph: pageOpenGraph({ title: 'Data', description: DATA_DESCRIPTION }),
        ...(robots && { robots }),
    };
};

export const dataPageQuery = (params: URLSearchParams): DataPageQuery => {
    const query: Record<string, string | string[]> = {};

    for (const key of new Set(params.keys())) {
        const values = params.getAll(key);

        query[key] = values.length > 1 ? values : (values[0] ?? '');
    }

    return query;
};

/**
 * Reads the URL through dataPageRobots, as the page's metadata does, so the two cannot disagree.
 */
export const dataPageNoindex = (params: URLSearchParams): boolean =>
    dataPageRobots(dataPageQuery(params)) !== undefined;
