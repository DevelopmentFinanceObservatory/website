import { cardHeadline } from '@/lib/cms/loader';
import { shareCard } from '@/lib/cms/shareCard';

// Read per request, so an edited headline shows without a deploy.
export const dynamic = 'force-dynamic';

/**
 * The link-preview card of a page at /page-card/<page>, under the page's own
 * headline (`siteCard` in src/lib/cms/loader.ts names it). Next serves an
 * `opengraph-image` file inside a route group, such as (site), at an address
 * with a hash, so the cards are a route of their own. The home page's card
 * is the site's, which a page that names no card of its own shows.
 */
export const GET = async (
    _request: Request,
    { params }: { params: Promise<{ page: string }> },
): Promise<Response> => {
    const { page } = await params;
    const headline = cardHeadline(page);

    return headline ? shareCard(headline) : new Response(null, { status: 404 });
};
