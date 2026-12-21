import { loadSiteCopy } from '@/lib/cms/loader';
import { shareCard } from '@/lib/cms/shareCard';
import { CARD_SIZE, CARD_TYPE } from '@/lib/site';

// The alternative text follows the copy, so the pages name it (`siteCard`
// in src/lib/cms/loader.ts).
export const size = CARD_SIZE;
export const contentType = CARD_TYPE;

// Read per request, so a share image published in the site settings shows
// without a deploy, and `next build` asks Sanity's CDN nothing.
export const dynamic = 'force-dynamic';

/** The site's card under the home page's headline (shareCard), which every
 *  page that names no card of its own shows. */
const OpenGraphImage = (): Promise<Response> => shareCard(loadSiteCopy().home.hero.lines);

export default OpenGraphImage;
