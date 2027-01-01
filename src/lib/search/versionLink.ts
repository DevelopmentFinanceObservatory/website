/**
 * `/data?spec=<spec_id>&v=<content_version>` opens one stored version, and `/data?spec=<spec_id>`
 * the latest data.
 * No DOM or path-alias dependency, so `node --test` imports this module directly.
 */

export type VersionLink = { specId: string; contentVersion: string | null };

export const SPEC_SHAPE = /^spec_[a-z0-9]+$/;
export const VERSION_SHAPE = /^cv_[a-z0-9]+$/;

export const versionDownloadHref = ({ specId, contentVersion }: VersionLink): string =>
    `/api/version-download/${specId}/${contentVersion}`;
