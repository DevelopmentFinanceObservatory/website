/**
 * The download sheet's choices and words: the format and bundle a viewer
 * picks, and the Download button's label and accessible name.
 *
 * This module has no DOM dependency, so `node --test` can import it directly.
 */

import type { DatasetFormat } from './searchClient.ts';

export type DownloadChoices = {
    format: DatasetFormat;
    bundle: boolean;
};

export const DEFAULT_DOWNLOAD_CHOICES: DownloadChoices = {
    format: 'csv',
    bundle: true,
};

type ButtonChoices = { formatLabel: string; bundle: boolean };

/**
 * The Download button's label: "Preparing…" while a download runs, otherwise
 * "Download <format label>", with " (zip)" while the bundle is on, since the
 * file that arrives is a zip.
 */
export const downloadButtonLabel = ({
    downloading,
    formatLabel,
    bundle,
}: ButtonChoices & { downloading: boolean }): string =>
    downloading ? 'Preparing…' : `Download ${formatLabel}${bundle ? ' (zip)' : ''}`;

/** The Download button's accessible name for the data called `name`:
 *  "Download CSV of <name>", with " as a zip" while the bundle is on. */
export const downloadAriaLabel = ({
    name,
    formatLabel,
    bundle,
}: ButtonChoices & { name: string }): string =>
    `Download ${formatLabel} of ${name}${bundle ? ' as a zip' : ''}`;
