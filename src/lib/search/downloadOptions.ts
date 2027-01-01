/** No DOM dependency, so `node --test` can import it. */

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

/** Says " (zip)" while the bundle is on, since the file that arrives is a zip. */
export const downloadButtonLabel = ({
    downloading,
    formatLabel,
    bundle,
}: ButtonChoices & { downloading: boolean }): string =>
    downloading ? 'Preparing…' : `Download ${formatLabel}${bundle ? ' (zip)' : ''}`;

export const downloadAriaLabel = ({
    name,
    formatLabel,
    bundle,
}: ButtonChoices & { name: string }): string =>
    `Download ${formatLabel} of ${name}${bundle ? ' as a zip' : ''}`;
