// No db, server-only or path-alias imports, so db/event-export.ts and node --test import it
// directly.

import type { ShareMode } from '../chat/shareMode.ts';
import type { ShareKind } from '../chat/sharePrune.ts';

/**
 * `query_link` is a search's `/data?q=` link, from a result with no dataset to share, so no share
 * stands behind it.
 */
export const SHARE_COPIED = ['link', 'embed_code', 'download_link', 'query_link'] as const;

export type ShareCopied = (typeof SHARE_COPIED)[number];

export type ShareCopyProps = {
    kind: ShareKind;
    copied: ShareCopied;
    shareId?: string;
    mode?: ShareMode;
};

/** Sent once the clipboard has the text. `share` has its mode at the moment of the copy. */
export const shareCopyProps = ({
    kind,
    copied,
    share,
}: {
    kind: ShareKind;
    copied: ShareCopied;
    share: { id: string; mode: ShareMode } | null;
}): ShareCopyProps => ({
    kind,
    copied,
    ...(share && { shareId: share.id, mode: share.mode }),
});
