import { versionsEnabled } from './versionsSetting.ts';

/**
 * V2_SEARCH_ENABLED moves the search page's question onto the API's v2
 * answer (route 4, `POST /v2/search/resolve`). It needs V2_VERSIONS_ENABLED
 * too, since a v2 answer's preview and download read the dataset's version
 * on the `/v2` path; with either off, search keeps today's v1 path. Exactly
 * `true` turns it on; unset, empty or any other value keeps it off. Read per
 * request, so a change to the Cloud Run service's environment needs no
 * rebuild.
 */
export const readSearchV2Enabled = ({
    search,
    versions,
}: {
    search: string | undefined;
    versions: boolean;
}): boolean => versions && search === 'true';

/** Whether V2_SEARCH_ENABLED, and with it V2_VERSIONS_ENABLED, is on in this
 *  server's environment. */
export const searchV2Enabled = (): boolean =>
    readSearchV2Enabled({ search: process.env.V2_SEARCH_ENABLED, versions: versionsEnabled() });
