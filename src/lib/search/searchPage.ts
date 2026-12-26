/** Old links use the v2 viewer when Search and version reads are enabled.
 * The v1 editor reads them during rollback, and the legacy viewer covers
 * Search enabled without version reads. */
export type SearchPage = 'v1' | 'v2' | 'legacy';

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
    shareFormat,
    linkFormat = null,
}: {
    /** V2_SEARCH_ENABLED (searchV2Enabled). */
    searchV2: boolean;
    /** V2_VERSIONS_ENABLED (versionsEnabled). */
    versions: boolean;
    /** The stored format of the share the URL opens: 1 for the v1 page's,
     *  2 for a v2 answer's, null for no share or one that could not be read. */
    shareFormat: 1 | 2 | null;
    /** The format of the dataset link the URL opens (linkFormatOf). */
    linkFormat?: 1 | 2 | null;
}): SearchPage => {
    if (shareFormat === 2 || (shareFormat === null && linkFormat === 2)) {
        return versions ? 'v2' : 'v1';
    }

    if (shareFormat === 1 || linkFormat === 1) {
        return searchV2 ? (versions ? 'v2' : 'legacy') : 'v1';
    }

    return searchV2 ? 'v2' : 'v1';
};
