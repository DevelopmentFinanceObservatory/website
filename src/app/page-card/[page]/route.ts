import { cardHeadline } from '@/lib/cms/loader';
import { shareCard } from '@/lib/cms/shareCard';
import { libraryEnabled } from '@/lib/library/enabled';

// Read per request, so an edited headline shows without a deploy.
export const dynamic = 'force-dynamic';

/**
 * The link-preview card of a page at /page-card/<page>, under the page's own
 * headline (`siteCard` in src/lib/cms/loader.ts names it). Next serves an
 * `opengraph-image` file inside a route group, such as (site), at an address
 * with a hash, so the cards are a route of their own. While LIBRARY_ENABLED
 * is off the Library's card is the site's, as an artifact's is, so the image
 * says nothing the page would not.
 */
export const GET = async (
    _request: Request,
    { params }: { params: Promise<{ page: string }> },
): Promise<Response> => {
    const { page } = await params;
    const headline = cardHeadline(page === 'library' && !libraryEnabled() ? 'home' : page);

    return headline ? shareCard(headline) : new Response(null, { status: 404 });
};
