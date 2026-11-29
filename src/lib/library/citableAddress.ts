import 'server-only';

import type { LibraryCardCite } from './artifact.ts';
import { artifactPath } from './artifact.ts';
import { libraryEnabled } from './enabled.ts';
import { publishedArtifactOfShare, type PublishedShare } from './store.ts';
import { CITE_LOOKUP_DEADLINE_MS } from '../share/readBudgets.ts';
import { SITE_ORIGIN } from '../site.ts';
import { sharePath } from '../studio/shareData.ts';

/**
 * The one address a share is cited by, wherever it is cited: a card's
 * citation in More Info on `/s/<id>` and `/embed/<id>`, the `Link:
 * rel="cite-as"` header of `/s/<id>/data.csv` and `/library/<slug>/data.csv`,
 * and the page link of its embed text. Every address is absolute on
 * `SITE_ORIGIN`, as the site's metadata, sitemap and Dataset blocks are, so
 * a citation copied from any host or server names the production page.
 */

type ArtifactOf = (shareId: string) => Promise<PublishedShare | null>;

/** The address share `shareId` is cited by: its Library page
 *  (`/library/<slug>`) when `slug` names the artifact on show that holds the
 *  share, else the share's own page (`/s/<id>`). */
export const citableAddress = (shareId: string, slug: string | null): string =>
    new URL(slug === null ? sharePath(shareId) : artifactPath(slug), SITE_ORIGIN).href;

/** How share `shareId` is cited: its address (`citableAddress`), and the
 *  citations the artifact holding it stored for its cards (`cardCites`), or
 *  null when no artifact stands for it. */
export type CitedShare = { citeAs: string; cardCites: readonly LibraryCardCite[] | null };

/**
 * How share `shareId` is cited, read from the Library's table: its Library
 * page and the artifact's stored citations when a published artifact holds
 * the share and the Library is open to everyone (LIBRARY_ENABLED), else its
 * own page and no citations. A closed Library's page answers 404 to a
 * reader, so it is no address to cite. A read that fails or runs past
 * `CITE_LOOKUP_DEADLINE_MS` logs one warning and answers the share's own
 * page, so a database fault leaves `/s/<id>`, `/embed/<id>`,
 * `/s/<id>/data.csv` and the embed text up and on time. The answer never
 * rejects.
 */
export const citedShareOf = async (
    shareId: string,
    artifactOf: ArtifactOf = publishedArtifactOfShare,
): Promise<CitedShare> => {
    const own = { citeAs: citableAddress(shareId, null), cardCites: null };
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<never>((_, reject) => {
        timer = setTimeout(
            () => reject(new Error(`no answer in ${CITE_LOOKUP_DEADLINE_MS} ms`)),
            CITE_LOOKUP_DEADLINE_MS,
        );
    });

    try {
        // A lookup that settles after the deadline settles unobserved: the
        // race has already handled its rejection.
        const artifact = libraryEnabled() ? await Promise.race([artifactOf(shareId), late]) : null;

        return artifact === null
            ? own
            : { citeAs: citableAddress(shareId, artifact.slug), cardCites: artifact.cardCites };
    } catch (error) {
        console.warn('library_citable_address_unavailable', {
            share: shareId,
            error: error instanceof Error ? error.message : String(error),
        });

        return own;
    } finally {
        clearTimeout(timer);
    }
};

/** The address share `shareId` is cited by (`citedShareOf`). */
export const citableAddressOf = async (
    shareId: string,
    artifactOf: ArtifactOf = publishedArtifactOfShare,
): Promise<string> => (await citedShareOf(shareId, artifactOf)).citeAs;
