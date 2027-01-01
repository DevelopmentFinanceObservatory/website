'use client';

import styles from './DataSearch.module.scss';
import DownloadOptions from './DownloadOptions';

import Button from '@/components/atoms/Button/Button';
import { followsNatively } from '@/lib/download';
import { downloadAriaLabel, downloadButtonLabel } from '@/lib/search/downloadOptions';
import { DATASET_FORMATS, type DatasetFormat } from '@/lib/search/searchClient';

export type DownloadSheetState = {
    optionsOpen: boolean;
    openOptions: (open: boolean) => void;
    format: DatasetFormat;
    setFormat: (format: DatasetFormat) => void;
    bundleOffered: boolean;
    bundle: boolean;
    toggleBundle: () => void;
    downloading: boolean;
    error: string | null;
    download: () => void;
};

/** The download sheet: the Download button, the chevron that opens the options dialog, and the
 *  refusal line. `href` makes the button a link to the file of the format chosen, the same element
 *  before and after hydration, so a focused control keeps its focus. Once hydrated, a plain click
 *  runs `state.download()`, which reports a refusal on the page, and a modifier-click or
 *  middle-click is left to the browser (`followsNatively`) and runs `onFollow`. */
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
            DATASET_FORMATS.find((entry) => entry.id === state.format)?.label ?? state.format,
        bundle: state.bundle && state.bundleOffered,
    };
    const label = downloadButtonLabel({
        ...choices,
        downloading: state.downloading,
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
                        // Next's Link leaves a click on a link with `download` to the browser.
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

            {state.error && (
                <p className={styles.downloadError} role="alert">
                    {state.error}
                </p>
            )}
        </>
    );
};

export default DatasetDownload;
