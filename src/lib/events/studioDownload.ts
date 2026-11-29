// No db, server-only or path-alias imports, so db/event-export.ts and
// node --test import it directly.

import type { Widget } from '../chat/widgets.ts';
import type { DatasetFormat } from '../search/searchClient.ts';
import type { StudioVariant } from '../studio/variant.ts';

/**
 * Where a `studio.download` started:
 * - `card`: a card's Download Data sheet in Studio.
 * - `share_dialog`: the Data tab of the Studio Share dialog.
 * - `library`: a card's Download Data sheet on a Library artifact page.
 * - `share`: a card's Download Data sheet in the data section of a share page.
 */
export const STUDIO_DOWNLOAD_SOURCES = ['card', 'share_dialog', 'library', 'share'] as const;

export type StudioDownloadSource = (typeof STUDIO_DOWNLOAD_SOURCES)[number];

/** The sources whose pages have no Studio layout, so their downloads carry no `variant`. */
export type PageDownloadSource = Extract<StudioDownloadSource, 'library' | 'share'>;

/** The props of `studio.download`, sent once the file is received. A
 *  modifier-click or middle-click on the Download link of a share page's
 *  data section or a Library page sends it on the click, since the browser
 *  fetches that file itself. */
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
