import 'server-only';

import { artifactPath } from './artifact.ts';
import { libraryEnabled } from './enabled.ts';
import { publishedSlugOfShare } from './store.ts';
import { SITE_ORIGIN } from '../site.ts';
import { sharePath } from '../studio/shareData.ts';

/**
 * The one address a share is cited by, wherever it is cited: a card's
 * citation in More Info on `/s/<id>` and `/embed/<id>`, the `Link:
 * rel="cite-as"` header of `/s/<id>/data.csv` and `/library/<slug>/data.csv`,
 * and the canonical link of `/s/<id>`. Every address is absolute on
 * `SITE_ORIGIN`, as the site's metadata, sitemap and Dataset blocks are, so
 * a citation copied from any host or server names the production page.
 */

/** The address share `shareId` is cited by: its Library page
 *  (`/library/<slug>`) when `slug` names the artifact on show that holds the
 *  share, else the share's own page (`/s/<id>`). */
export const citableAddress = (shareId: string, slug: string | null): string =>
    new URL(slug === null ? sharePath(shareId) : artifactPath(slug), SITE_ORIGIN).href;

/** The Library page of share `shareId`, absolute, when a published artifact
 *  holds the share and the Library is open to everyone (LIBRARY_ENABLED),
 *  else null. A closed Library's page answers 404 to a reader, so it is no
 *  address to cite. */
export const libraryAddressOf = async (shareId: string): Promise<string | null> => {
    const slug = libraryEnabled() ? await publishedSlugOfShare(shareId) : null;

    return slug === null ? null : citableAddress(shareId, slug);
};

/** The address share `shareId` is cited by (`citableAddress`), read from the
 *  Library's table. */
export const citableAddressOf = async (shareId: string): Promise<string> =>
    (await libraryAddressOf(shareId)) ?? citableAddress(shareId, null);
