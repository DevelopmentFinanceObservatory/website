/**
 * Version links: `/data?spec=<spec_id>&v=<content_version>` opens one stored
 * version of a dataset on the search page, and `/data?spec=<spec_id>` alone
 * opens the definition's latest data. This module holds their id shapes.
 *
 * This module has no DOM or path-alias dependency, so `node --test` imports
 * it directly.
 */

export type VersionLink = { specId: string; contentVersion: string | null };

export const SPEC_SHAPE = /^spec_[a-z0-9]+$/;
export const VERSION_SHAPE = /^cv_[a-z0-9]+$/;

export const versionDownloadHref = ({ specId, contentVersion }: VersionLink): string =>
    `/api/version-download/${specId}/${contentVersion}`;
