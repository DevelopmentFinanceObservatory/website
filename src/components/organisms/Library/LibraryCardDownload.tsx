'use client';

import { useState, useSyncExternalStore } from 'react';

import DatasetDownload, {
    type DownloadSheetState,
} from '@/components/organisms/DataSearch/DatasetDownload';
import { downloadUrl } from '@/lib/download';
import { track } from '@/lib/events/client';
import type { StudioDownloadProps } from '@/lib/events/studioDownload';
import type { LibraryChartData } from '@/lib/library/chartData';
import { DATASET_FORMATS, type DatasetFormat } from '@/lib/search/searchClient';
import { LIBRARY_FIRST_CHOICE, pinnedDownloadHref } from '@/lib/studio/cardDownload';

// Whether the page has hydrated never changes once it has.
const subscribeNever = () => () => {};

/** Download data for one Library card: Studio's split button
 *  (`DatasetDownload`) over the card and frame the page drew. Its Download
 *  button is a link to the file of the format chosen (`pinnedDownloadHref`):
 *  the card's pinned CSV at `href` until the reader picks another format or
 *  the bundle, the same link a reader without JavaScript follows. The
 *  browser downloads every format from the link, so a plain click, a
 *  modifier-click, a middle-click and "Save link as" all fetch the file the
 *  button names, and each file saves under the CSV's name (`fileBase`) with
 *  its format's extension. A click on the link or on the options dialog's
 *  Download button records `studio.download` as the download starts. The
 *  chevron waits for hydration. `name` names the card in the button's
 *  accessible name. `bordered` and `buttonClassName` style it for a row of
 *  actions. */
export const LibraryCardDownload = ({
    download: { kind, ref, shared, fileBase },
    href,
    name,
    bordered = false,
    buttonClassName,
}: {
    download: NonNullable<LibraryChartData['download']>;
    href: string;
    name: string;
    bordered?: boolean;
    buttonClassName?: string;
}) => {
    const [format, setFormat] = useState<DatasetFormat>(LIBRARY_FIRST_CHOICE.format);
    const [bundle, setBundle] = useState(LIBRARY_FIRST_CHOICE.bundle);
    const [optionsOpen, setOptionsOpen] = useState(false);
    const hydrated = useSyncExternalStore(
        subscribeNever,
        () => true,
        () => false,
    );
    const fileHref = pinnedDownloadHref({ csvHref: href, shared, fileBase }, { format, bundle });

    const record = () =>
        track('studio.download', {
            format,
            bundle,
            kind,
            cardId: ref.component_id,
            shared: true,
            source: 'library',
        } satisfies StudioDownloadProps);

    const state: DownloadSheetState = {
        optionsOpen,
        openOptions: setOptionsOpen,
        optionsPending: false,
        formatChoices: [...DATASET_FORMATS],
        format,
        setFormat,
        bundleOffered: true,
        bundle,
        toggleBundle: () => setBundle((prev) => !prev),
        enrichmentGroups: [],
        enrichment: [],
        totalsNote: null,
        toggleEnrichment: () => {},
        downloading: false,
        progress: null,
        error: null,
        download: async () => {
            downloadUrl(fileHref);
            record();
        },
    };

    return (
        <DatasetDownload
            state={state}
            bordered={bordered}
            buttonClassName={buttonClassName}
            href={fileHref}
            onFollow={record}
            hydrated={hydrated}
            name={name}
        />
    );
};
