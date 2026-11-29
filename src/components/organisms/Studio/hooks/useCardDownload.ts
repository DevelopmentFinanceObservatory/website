'use client';

import { useState } from 'react';

import { useStudioVariant } from './studioContext';

import type { DownloadSheetState } from '@/components/organisms/DataSearch/DatasetDownload';
import type { CardRef, Widget } from '@/lib/chat/widgets';
import { downloadBlob } from '@/lib/download';
import { track } from '@/lib/events/client';
import type { StudioDownloadProps } from '@/lib/events/studioDownload';
import { DATASET_FORMATS, type DatasetFormat } from '@/lib/search/searchClient';
import {
    CardDownloadError,
    cardDownloadMessage,
    fetchCardData,
    type SharedCardAddress,
} from '@/lib/studio/cardDownload';

/**
 * The download sheet's state for one card's own rows, over the export
 * route, or over the share's data route when `shared` names the card on a
 * share. Either route takes a format and the bundle flag only, so the
 * sheet offers no extra columns, and keeps its choices for this card only.
 * A saved file records `studio.download` with the card's `kind` and
 * `source`, the page the sheet is on: `card` for Studio and its shares, with
 * the Studio layout, and `library` for a Library artifact page. With
 * `fileBase`, every file saves under that name with its format's extension.
 */
export const useCardDownload = (
    ref: CardRef,
    kind: Widget['kind'],
    shared: SharedCardAddress | null = null,
    source: 'card' | 'library' = 'card',
    fileBase?: string,
): DownloadSheetState => {
    const [format, setFormat] = useState<DatasetFormat>('csv');
    // Before hydration a Library page's Download button links to the card's
    // pinned CSV on the Library's CSV route. The hydrated button reads the
    // share's data route, so its first download is a bare CSV too, of the
    // same pinned rows, saved under the Library route's name (`fileBase`).
    const [bundle, setBundle] = useState(source !== 'library');
    const [optionsOpen, setOptionsOpen] = useState(false);
    const [downloading, setDownloading] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const variant = useStudioVariant();

    const download = async () => {
        setDownloading(true);
        setError(null);

        try {
            const { blob, fileName } = await fetchCardData(
                ref,
                { format, bundle },
                { shared, fileBase },
            );

            downloadBlob(blob, fileName);
            const props = {
                format,
                bundle,
                kind,
                cardId: ref.component_id,
                shared: shared !== null,
            };

            track(
                'studio.download',
                (source === 'library'
                    ? { ...props, source }
                    : { ...props, source, variant }) satisfies StudioDownloadProps,
            );
        } catch (caught) {
            setError(
                caught instanceof CardDownloadError ? caught.message : cardDownloadMessage(null),
            );
        } finally {
            setDownloading(false);
        }
    };

    return {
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
        downloading,
        progress: null,
        error,
        download,
    };
};
