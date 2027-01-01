import 'server-only';

import type { LibraryCardCite } from './artifact.ts';
import { artifactPath } from './artifact.ts';
import { libraryEnabled } from './enabled.ts';
import { publishedArtifactOfShare, publishedSlugOfShare, type PublishedShare } from './store.ts';
import { CITE_LOOKUP_DEADLINE_MS } from '../share/readBudgets.ts';
import { SITE_ORIGIN } from '../site.ts';
import { sharePath } from '../studio/shareData.ts';

/**
 * The one address a share is cited by. Every address is absolute on `SITE_ORIGIN`, so a citation
 * copied from any host or server names the production page.
 */

type ArtifactOf = (shareId: string) => Promise<PublishedShare | null>;
type SlugOf = (shareId: string) => Promise<string | null>;

/** The Library page when `slug` is given. For a component page, pass its code as `shareId`. */
export const citableAddress = (shareId: string, slug: string | null): string =>
    new URL(slug === null ? sharePath(shareId) : artifactPath(slug), SITE_ORIGIN).href;

export type CitedShare = { citeAs: string; cardCites: readonly LibraryCardCite[] | null };

export const citedBy = (shareId: string, artifact: PublishedShare | null): CitedShare =>
    artifact === null
        ? { citeAs: citableAddress(shareId, null), cardCites: null }
        : { citeAs: citableAddress(shareId, artifact.slug), cardCites: artifact.cardCites };

// A closed Library's page answers 404 to a reader, so it is no address to cite. A read that fails
// or runs past `CITE_LOOKUP_DEADLINE_MS` answers `own`, so a database fault leaves the share pages
// up and on time. The answer never rejects.
const whileOpen = async <T>(shareId: string, read: () => Promise<T>, own: T): Promise<T> => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<never>((_, reject) => {
        timer = setTimeout(
            () => reject(new Error(`no answer in ${CITE_LOOKUP_DEADLINE_MS} ms`)),
            CITE_LOOKUP_DEADLINE_MS,
        );
    });

    try {
        // The race has already handled a late read's rejection.
        return libraryEnabled() ? await Promise.race([read(), late]) : own;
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

/**
 * Its Library page and stored citations when a published artifact has the share and the Library is
 * open, else the share's page and no citations. `address` names the share's page: a component
 * page's code, or its id.
 */
export const citedShareOf = async (
    shareId: string,
    address: string = shareId,
    artifactOf: ArtifactOf = publishedArtifactOfShare,
): Promise<CitedShare> =>
    whileOpen(
        shareId,
        async () => citedBy(address, await artifactOf(shareId)),
        citedBy(address, null),
    );

export const citableAddressOf = async (
    shareId: string,
    address: string = shareId,
    slugOf: SlugOf = publishedSlugOfShare,
): Promise<string> =>
    whileOpen(
        shareId,
        async () => citableAddress(address, await slugOf(shareId)),
        citableAddress(address, null),
    );
