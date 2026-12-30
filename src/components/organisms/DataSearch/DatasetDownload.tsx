'use client';

import styles from './DataSearch.module.scss';
import DownloadOptions from './DownloadOptions';

import Button from '@/components/atoms/Button/Button';
import { followsNatively } from '@/lib/download';
import {
    downloadAriaLabel,
    downloadButtonLabel,
    type EnrichmentGroup,
} from '@/lib/search/downloadOptions';
import type { OperationProgress } from '@/lib/search/operationProgress';
import type { DATASET_FORMATS, DatasetFormat } from '@/lib/search/searchClient';

/** What the sheet and its dialog read: Search's useDatasetDownload and a
 *  Studio card's useCardDownload both return it. */
export type DownloadSheetState = {
    optionsOpen: boolean;
    openOptions: (open: boolean) => void;
    optionsPending: boolean;
    formatChoices: readonly (typeof DATASET_FORMATS)[number][];
    format: DatasetFormat;
    setFormat: (format: DatasetFormat) => void;
    bundleOffered: boolean;
    bundle: boolean;
    toggleBundle: () => void;
    enrichmentGroups: EnrichmentGroup[];
    enrichment: string[];
    toggleEnrichment: (token: string) => void;
    totalsNote: string | null;
    downloading: boolean;
    progress: OperationProgress | null;
    error: string | null;
    download: () => void;
    // Studio's card download pins nothing, so it supplies no note, and
    // offers the bundle with every format.
    pinNote?: string | null;
    bundleUnavailable?: boolean;
};

/**
 * The download sheet: the Download button, which repeats the viewer's last
 * choices in one click, the chevron that opens the Download options dialog
 * (format, the bundle's README and citations, the extra columns this
 * dataset offers), and the refusal line. State comes from useDatasetDownload
 * or, for a Studio card, useCardDownload.
 *
 * `bordered` draws both buttons small and bordered at their content width,
 * as the buttons of a row of actions, each with `buttonClassName`. `href`
 * makes the Download button a link with `download` to the file of the
 * format chosen, the same element before and after hydration, so a focused
 * control keeps its focus. Before hydration the browser follows the link on
 * any click. Once hydrated, a plain primary click runs `state.download()`,
 * which reports a refusal on the page, and a modifier-click or middle-click
 * is left to the browser (`followsNatively`) and runs `onFollow`. While a
 * download runs the link is `aria-disabled` and ignores plain clicks.
 * `hydrated` false disables the chevron, whose dialog needs the page
 * hydrated. `name` names the data the button downloads in its accessible
 * name.
 */
const DatasetDownload = ({
    state,
    bordered = false,
    buttonClassName,
    href,
    onFollow,
    hydrated = true,
    name,
}: {
    state: DownloadSheetState;
    bordered?: boolean;
    buttonClassName?: string;
    href?: string;
    onFollow?: () => void;
    hydrated?: boolean;
    name?: string | null;
}) => {
    const choices = {
        formatLabel:
            state.formatChoices.find((entry) => entry.id === state.format)?.label ?? state.format,
        bundleOffered: state.bundleOffered,
        bundle: state.bundle,
    };
    const label = downloadButtonLabel({
        ...choices,
        downloading: state.downloading,
        progress: state.progress,
    });
    const look = bordered
        ? ({ variant: 'bordered', small: true } as const)
        : ({ full: true } as const);
    const main = {
        ...look,
        className: buttonClassName,
        'aria-label':
            name && !state.downloading ? downloadAriaLabel({ ...choices, name }) : undefined,
    };

    return (
        <>
            <div className={styles.downloadRow}>
                {href ? (
                    <Button
                        {...main}
                        href={href}
                        prefetch={false}
                        // Next's Link leaves a click on a link with
                        // `download` to the browser.
                        download=""
                        aria-disabled={state.downloading || undefined}
                        onClick={(event) => {
                            if (followsNatively(event)) {
                                onFollow?.();

                                return;
                            }

                            event.preventDefault();

                            if (!state.downloading) {
                                state.download();
                            }
                        }}
                        onAuxClick={(event) => {
                            if (event.button === 1) {
                                onFollow?.();
                            }
                        }}
                    >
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
                    disabled={!hydrated}
                    onClick={() => state.openOptions(true)}
                />
            </div>
            <DownloadOptions state={state} downloadLabel={label} />

            {state.pinNote && !state.error && (
                <p className={styles.downloadNote}>{state.pinNote}</p>
            )}

            {state.error && (
                <p className={styles.downloadError} role="alert">
                    {state.error}
                </p>
            )}
        </>
    );
};

export default DatasetDownload;
