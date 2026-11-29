'use client';

import styles from './DataSearch.module.scss';
import DownloadOptions from './DownloadOptions';
import type { DatasetDownloadState } from './useDatasetDownload';

import Button from '@/components/atoms/Button/Button';
import { operationProgressText } from '@/lib/search/view';

/** What the sheet and its dialog read: Search's useDatasetDownload and a
 *  Studio card's useCardDownload both return it. */
export type DownloadSheetState = Pick<
    DatasetDownloadState,
    | 'optionsOpen'
    | 'openOptions'
    | 'optionsPending'
    | 'formatChoices'
    | 'format'
    | 'setFormat'
    | 'bundleOffered'
    | 'bundle'
    | 'toggleBundle'
    | 'enrichmentGroups'
    | 'enrichment'
    | 'toggleEnrichment'
    | 'totalsNote'
    | 'downloading'
    | 'progress'
    | 'error'
    | 'download'
>;

/**
 * The download sheet: the Download button, which repeats the viewer's last
 * choices in one click, the chevron that opens the Download options dialog
 * (format, the bundle's README and citations, the extra columns this
 * dataset offers), and the refusal line. State comes from useDatasetDownload
 * or, for a Studio card, useCardDownload.
 *
 * `bordered` draws both buttons small and bordered at their content width,
 * as the buttons of a row of actions, each with `buttonClassName`. `href`
 * makes the Download button a link to that file, for a page that has not
 * hydrated, with the same text, and disables the chevron, whose dialog needs
 * the page hydrated. `name` names the data the button downloads
 * in its accessible name.
 */
const DatasetDownload = ({
    state,
    bordered = false,
    buttonClassName,
    href,
    name,
}: {
    state: DownloadSheetState;
    bordered?: boolean;
    buttonClassName?: string;
    href?: string;
    name?: string | null;
}) => {
    const label = state.downloading
        ? state.progress
            ? operationProgressText(state.progress)
            : 'Preparing…'
        : `Download ${
              state.formatChoices.find((entry) => entry.id === state.format)?.label ?? state.format
          }`;
    const look = bordered
        ? ({ variant: 'bordered', small: true } as const)
        : ({ full: true } as const);
    const main = {
        ...look,
        className: buttonClassName,
        'aria-label': name && !state.downloading ? `${label} of ${name}` : undefined,
    };

    return (
        <>
            <div className={styles.downloadRow}>
                {href ? (
                    <Button {...main} href={href} prefetch={false}>
                        {label}
                    </Button>
                ) : (
                    <Button {...main} onClick={() => state.download()} disabled={state.downloading}>
                        {label}
                    </Button>
                )}
                <Button
                    {...(bordered ? look : {})}
                    className={buttonClassName}
                    icon="chevron-down"
                    aria-label={name ? `Download options for ${name}` : 'Download options'}
                    aria-haspopup="dialog"
                    aria-expanded={state.optionsOpen}
                    data-open={state.optionsOpen}
                    disabled={href !== undefined}
                    onClick={() => state.openOptions(true)}
                />
            </div>
            <DownloadOptions state={state} downloadLabel={label} />

            {state.error && (
                <p className={styles.downloadError} role="alert">
                    {state.error}
                </p>
            )}
        </>
    );
};

export default DatasetDownload;
