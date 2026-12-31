'use client';

import { useState } from 'react';

import { useStudioVariant } from './studioContext';

import type { DownloadSheetState } from '@/components/organisms/DataSearch/DatasetDownload';
import { useLeaveSignal } from '@/hooks/useLeaveSignal';
import type { CardRef, Widget } from '@/lib/chat/widgets';
import { downloadBlob } from '@/lib/download';
import { track } from '@/lib/events/client';
import type { PageDownloadSource, StudioDownloadProps } from '@/lib/events/studioDownload';
import { DATASET_FORMATS, type DatasetFormat } from '@/lib/search/searchClient';
import {
    CardDownloadError,
    cardDownloadMessage,
    fetchCardData,
    PINNED_FIRST_CHOICE,
    servedOptions,
    type SharedCardAddress,
} from '@/lib/studio/cardDownload';

/**
 * The download sheet's state for one card's own rows, over the export
 * route, or over the share's data route when `shared` names the card on a
 * share. Either route takes a format and the bundle flag only, so the
 * sheet offers no extra columns, and keeps its choices for this card only.
 * A saved file records `studio.download` with the card's `kind`, once the
 * file has arrived. With `page`, the sheet is the Download link of a share
 * or Library page (`CardDataDownload`): it starts on a bare CSV
 * (`PINNED_FIRST_CHOICE`), the file the link names before any choice, saves
 * every file under `fileBase` with its format's extension when one is
 * given, and records the page's `source`, with no Studio layout.
 */
export const useCardDownload = (
    ref: CardRef,
    kind: Widget['kind'],
    shared: SharedCardAddress | null = null,
    page: { source: PageDownloadSource; fileBase?: string } | null = null,
): DownloadSheetState => {
    const [format, setFormat] = useState<DatasetFormat>(page ? PINNED_FIRST_CHOICE.format : 'csv');
    const [bundle, setBundle] = useState(page ? PINNED_FIRST_CHOICE.bundle : true);
    const [optionsOpen, setOptionsOpen] = useState(false);
    const [downloading, setDownloading] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const variant = useStudioVariant();
    const leaveSignal = useLeaveSignal();
    const bundleOffered = servedOptions(ref, { format, bundle: true }, shared).bundle;

    const download = async () => {
        const signal = leaveSignal();

        setDownloading(true);
        setError(null);

        try {
            const { blob, fileName } = await fetchCardData(
                ref,
                { format, bundle },
                { shared, signal, fileBase: page?.fileBase },
            );

            downloadBlob(blob, fileName);
            const props = {
                format,
                bundle: bundle && bundleOffered,
                kind,
                cardId: ref.component_id,
                shared: shared !== null,
            };

            track(
                'studio.download',
                (page
                    ? { ...props, source: page.source }
                    : { ...props, source: 'card', variant }) satisfies StudioDownloadProps,
            );
        } catch (caught) {
            if (signal.aborted) return;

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
        bundleOffered,
        bundleUnavailable: !bundleOffered,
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
