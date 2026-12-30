/**
 * Version links: `/data?spec=<spec_id>&v=<content_version>` opens one stored
 * version of a dataset on the search page, and `/data?spec=<spec_id>` alone
 * opens the definition's latest data. This module holds their id shapes, and
 * picks the file to offer from a version manifest.
 *
 * This module has no DOM or path-alias dependency, so `node --test` imports
 * it directly.
 */

import type { ArtifactEntryModel, Manifest } from './v1Wire.ts';

export type VersionLink = { specId: string; contentVersion: string | null };

export const SPEC_SHAPE = /^spec_[a-z0-9]+$/;
export const VERSION_SHAPE = /^cv_[a-z0-9]+$/;

/** The fields of a version manifest the site's file links read. */
export type VersionLinkDocument = Pick<Manifest, 'content_version' | 'definition'> &
    Partial<Pick<Manifest, 'artifacts'>>;

/** The format a listed file was rendered in, or null for a rendering with none, such as the
 *  series statistics. */
const formatOf = ({ rendering }: Pick<ArtifactEntryModel, 'rendering'>): string | null =>
    typeof rendering.format === 'string' && rendering.format ? rendering.format : null;

/** The canonical frame a version manifest lists: the API's internal storage
 *  form, which the site offers in no download format. */
export const isCanonicalFrame = (artifact: Pick<ArtifactEntryModel, 'rendering'>): boolean =>
    formatOf(artifact) === 'frame';

/**
 * The version's file to offer, by its stable link, with its digest for a pin:
 * the bundle, else its first data file. A statistics rendering carries no
 * format and the canonical frame is no download format, so neither is ever
 * offered. `/api/version-download` and `/s/<id>/download` redirect to it.
 */
export const storedDownload = (document: {
    artifacts?: ArtifactEntryModel[];
}): { url: string; format: string; digest: string } | null => {
    const files = (document.artifacts ?? []).flatMap((artifact) => {
        const format = formatOf(artifact);

        return artifact.url && format && !isCanonicalFrame(artifact)
            ? [
                  {
                      url: artifact.url,
                      format,
                      digest: artifact.artifact_digest,
                      bundle: artifact.rendering.bundle === true,
                  },
              ]
            : [];
    });
    const bundle = files.find((file) => file.bundle);
    const file = bundle ?? files[0];

    return file
        ? { url: file.url, format: bundle ? 'zip' : file.format, digest: file.digest }
        : null;
};

export const versionDownloadHref = ({ specId, contentVersion }: VersionLink): string =>
    `/api/version-download/${specId}/${contentVersion}`;
