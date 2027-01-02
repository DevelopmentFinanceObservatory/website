/**
 * V2_VERSIONS_ENABLED moves downloads onto the API's `/v2` version path and
 * opens the site's `/v2/*` gateway (src/app/v2). On, a download from the
 * search page requests the dataset's version (`POST /v2/datasets/{id}/versions`)
 * and opens the file its facts list, and the download sheet offers no extra
 * columns, since every stored file holds every enrichment column. Off, both
 * keep today's v1 path and `/v2/*` answers 404. Exactly `true` turns it on;
 * unset, empty or any other value keeps it off. Read per request, so a change
 * to the Cloud Run service's environment needs no rebuild.
 */
export const readVersionsEnabled = (value: string | undefined): boolean => value === 'true';

/** Whether V2_VERSIONS_ENABLED is on in this server's environment. */
export const versionsEnabled = (): boolean => readVersionsEnabled(process.env.V2_VERSIONS_ENABLED);
