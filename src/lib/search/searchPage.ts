/**
 * Which search page renders `/data`: the v1 page (DataSearch) or the v2
 * answer's (DataSearchV2). A link that opens something stored goes to the
 * page for the format it was stored in, whatever V2_SEARCH_ENABLED says,
 * since a stored link outlives the switch:
 *
 * - an edited search's permalink (`s`) holds v1 entries, which only the v1
 *   page replays, so its edits survive with v2 search on;
 * - a share made on the v1 page replays on the v1 page;
 * - a dataset link (`?spec=`) opens on the page that wrote it
 *   (linkFormatOf): one the v2 page wrote on the v2 page with
 *   V2_VERSIONS_ENABLED on, and on the v1 page, as any dataset link, with
 *   it off;
 * - a v2 answer's share (`identityVersion: 2`) opens on the v2 page, which
 *   reads it on the `/v2` version path. With V2_VERSIONS_ENABLED off that
 *   path is closed, and the v1 page opens the v1 snapshot form of the same
 *   versions that the share holds (fetchSearchShare, versionShare.ts).
 *
 * Anything else follows the switch.
 *
 * No database or path-alias dependency, so `node --test` imports it.
 */

export type SearchPage = 'v1' | 'v2';

/** The query parameter a dataset link (`?spec=`) the v2 page writes carries,
 *  `2`, naming the format it was written in. A dataset link without it was
 *  written on the v1 path: by the v1 page, or in a downloaded bundle. */
export const LINK_FORMAT_PARAM = 'iv';

type Params = { get(name: string): string | null; has(name: string): boolean };

/** The format of the dataset link `params` carry: 2 for one the v2 page
 *  wrote, 1 for any other `?spec=` link, null for none. */
export const linkFormatOf = (params: Params): 1 | 2 | null =>
    params.has('spec') ? (params.get(LINK_FORMAT_PARAM) === '2' ? 2 : 1) : null;

export const searchPageFor = ({
    searchV2,
    versions,
    permalink,
    shareFormat,
    linkFormat = null,
}: {
    /** V2_SEARCH_ENABLED (searchV2Enabled). */
    searchV2: boolean;
    /** V2_VERSIONS_ENABLED (versionsEnabled). */
    versions: boolean;
    /** Whether the URL carries an edited search's permalink (`s`). */
    permalink: boolean;
    /** The stored format of the share the URL opens: 1 for the v1 page's,
     *  2 for a v2 answer's, null for no share or one that could not be read. */
    shareFormat: 1 | 2 | null;
    /** The format of the dataset link the URL opens (linkFormatOf). */
    linkFormat?: 1 | 2 | null;
}): SearchPage => {
    if (shareFormat === 2 || (shareFormat === null && linkFormat === 2)) {
        return versions ? 'v2' : 'v1';
    }

    if (shareFormat === 1 || permalink || linkFormat === 1) {
        return 'v1';
    }

    return searchV2 ? 'v2' : 'v1';
};
