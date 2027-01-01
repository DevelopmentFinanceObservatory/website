// No db, server-only or path-alias imports, so db/event-export.ts and node --test import it
// directly.

import type { Widget } from '../chat/widgets.ts';
import type { DatasetFormat } from '../search/searchClient.ts';
import type { StudioVariant } from '../studio/variant.ts';

/**
 * `card`, `library` and `share` are a card's Download Data sheet in Studio, on a Library page and
 * on a share page. `share_dialog` is the Studio Share dialog's Data tab.
 */
export const STUDIO_DOWNLOAD_SOURCES = ['card', 'share_dialog', 'library', 'share'] as const;

export type StudioDownloadSource = (typeof STUDIO_DOWNLOAD_SOURCES)[number];

export type PageDownloadSource = Extract<StudioDownloadSource, 'library' | 'share'>;

/** Sent once the file is received. On a share or Library page a modifier-click or middle-click
 *  sends it on the click, since the browser fetches that file itself. */
export type StudioDownloadProps = {
    format: DatasetFormat;
    bundle: boolean;
    kind: Widget['kind'];
    cardId: string;
    shared: boolean;
} & (
    | { source: Exclude<StudioDownloadSource, PageDownloadSource>; variant: StudioVariant }
    | { source: PageDownloadSource }
);
