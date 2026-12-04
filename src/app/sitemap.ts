import type { MetadataRoute } from 'next';

import { docsFlagOf } from '@/lib/docs/layout/flag';
import { API_REFERENCE_URL, apiReferenceServed } from '@/lib/docs/reference/reference';
import { apiReference } from '@/lib/docs/reference/served';
import { docsCorpus } from '@/lib/docs/source/source';
import { libraryEnabled } from '@/lib/library/enabled';
import { librarySlugs } from '@/lib/library/store';
import { SITE_ORIGIN } from '@/lib/site';
import { sitemapPaths } from '@/lib/sitemap';
import { loadSources } from '@/lib/sources/graph';

// Rendered per request, like the Sources page, so `next build` does not
// depend on the graph answering. The catalogue read is cached for an hour.
export const dynamic = 'force-dynamic';

// A graph failure drops the source pages and keeps the rest: a sitemap with
// fewer URLs removes nothing from the index, and a 500 serves none.
const sourceIds = async (): Promise<string[]> => {
    try {
        return (await loadSources()).map((source) => source.id);
    } catch (error) {
        console.error('sitemap: the source pages are left out', error);

        return [];
    }
};

// A docs corpus that cannot load, or none set, drops the docs pages.
const docsUrls = async (): Promise<string[]> => {
    try {
        return (await docsCorpus()).source.getPages().map((page) => page.url);
    } catch (error) {
        console.error('sitemap: the docs pages are left out', error);

        return [];
    }
};

// The API reference's pages, while it is served (apiReferenceServed) and
// DOCS_FUMADOCS is on: a crawler sends no layout cookie, so under `preview`
// it gets the classic layout, which has no reference pages. No reference
// built drops them.
const apiReferenceUrls = async (): Promise<string[]> => {
    if (docsFlagOf(process.env.DOCS_FUMADOCS) !== 'on' || !apiReferenceServed(process.env)) {
        return [];
    }

    const reference = await apiReference();

    return reference
        ? [API_REFERENCE_URL, ...reference.operations.map((operation) => operation.url)]
        : [];
};

// A database failure drops the artifact pages for the same reason.
const artifactSlugs = async (): Promise<string[]> => {
    try {
        return await librarySlugs();
    } catch (error) {
        console.error('sitemap: the Library pages are left out', error);

        return [];
    }
};

const sitemap = async (): Promise<MetadataRoute.Sitemap> =>
    sitemapPaths({
        docsUrls: [...(await docsUrls()), ...(await apiReferenceUrls())],
        sourceIds: await sourceIds(),
        librarySlugs: libraryEnabled() ? await artifactSlugs() : null,
    }).map((path) => ({
        url: `${SITE_ORIGIN}${path}`,
    }));

export default sitemap;
