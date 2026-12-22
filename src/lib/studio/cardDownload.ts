/**
 * Download Data for a Studio card. A card's own rows come from the
 * Presentation API's export route, `GET /api/presentation/components/{id}/
 * revisions/{revision}/data?format=&bundle=`, through the site's proxy: every
 * frame row behind a value the card shows, as CSV, Excel or Parquet, zipped
 * with its README, `CITATION.cff` and `datapackage.json` unless `bundle` is
 * false.
 *
 * A card of a share is drawn on the frame its slot serves: the newest for a
 * live share, and the one pinned for a snapshot, which a live share made a
 * snapshot keeps from the switch. Neither need be the stored revision's.
 * Its rows come from the share's own route,
 * `GET /api/share/{id}/cards/{cardId}/data?slot=&format=&bundle=`, which
 * serves the rows of that frame, in every format and as a bundle or a bare
 * file. A card of a share that no slot draws, such as a stored card or
 * every card of a conversation share made before conversation shares held
 * slots, exports its own revision.
 */

import { COMPONENT_ID } from '../components/paths.ts';
import type { CardRef, FrameRef, Widget } from '../chat/widgets.ts';
import { refusalRetryable } from '../search/refusalRetryable.ts';
import type { DatasetFormat } from '../search/searchClient.ts';
import {
    namedWithdrawal,
    THIS_VERSION_WITHDRAWN,
    VERSION_WITHDRAWN,
    WITHDRAWN_TEXT,
} from '../search/withdrawn.ts';
import { type ServedCard, servedPin } from '../share/servedCard.ts';
import { type LiveCardState, liveFailureKind } from './liveCards.ts';

export type CardDataOptions = { format: DatasetFormat; bundle: boolean };

/** The revision a card's Download Data exports, or null for a text card and
 *  a card saved before cards kept their revision. */
export const cardRefOf = (widget: Widget): CardRef | null =>
    (widget.kind !== 'text' && widget.ref) || null;

/** component_id → the revision each card draws: what a card-scoped turn
 *  addresses after a saved conversation is reopened. */
export const cardRevisions = (widgets: Widget[]): Map<string, number> =>
    new Map(
        widgets.flatMap((widget) => {
            const ref = cardRefOf(widget);

            return ref ? [[ref.component_id, ref.revision] as const] : [];
        }),
    );

/** Restore only the refs known to the saved session. Legacy saves use their cards. */
export const restoreCardRevisions = (saved?: {
    sessionId: string | null;
    widgets: Widget[];
    componentRefs?: CardRef[];
}): Map<string, number> => {
    if (!saved?.sessionId) {
        return new Map();
    }

    return saved.componentRefs
        ? new Map(saved.componentRefs.map((ref) => [ref.component_id, ref.revision]))
        : cardRevisions(saved.widgets);
};

const componentDataPath = (componentId: string, revision: string | number): string =>
    `/api/presentation/components/${encodeURIComponent(componentId)}/revisions/${encodeURIComponent(String(revision))}/data`;

/** A card of a share, as its data route names it: the share, the card, the
 *  slot that draws it (from 1), and, where a page drew the card on a known
 *  frame, that card and frame (`pin`), so the file holds the page's values
 *  whatever the slot serves by then. `live` is the share's mode, which picks
 *  the sentence a refused pin shows (`cardDownloadMessage`). `lost` marks a
 *  live card that shows as moved on (`liveFailureKind` `moved`), which draws
 *  no values, so it offers no file. */
export type SharedCardAddress = {
    shareId: string;
    cardId: string;
    slot: number;
    live: boolean;
    pin?: { card: CardRef; frame: FrameRef };
    lost?: true;
};

/** The address of a card on `share`, or null when no slot of the share
 *  draws it, or there is no share: the card then exports its own revision.
 *  A share is live unless its `live` is false, as Studio reads it. A live
 *  share's card is downloaded on the card and frame it was drawn from, its
 *  reference in `canvas.served` (the browser's fills) or else in
 *  `share.served` (the server's reads), so the file holds the values the
 *  card shows; a card not drawn yet has none and downloads what the slot
 *  serves. A live card whose state in `canvas.states` says it moved on is
 *  `lost`, with no pin. A snapshot's slot serves its pinned frame itself. */
export const sharedCardAddress = (
    share:
        | {
              id: string;
              live?: boolean;
              slots?: Record<string, number>;
              served?: Record<string, ServedCard>;
          }
        | undefined,
    cardId: string,
    canvas?: {
        served?: Record<string, ServedCard>;
        states?: Record<string, LiveCardState>;
    },
): SharedCardAddress | null => {
    const slot = share?.slots?.[cardId];

    if (!share || slot === undefined) {
        return null;
    }

    const live = share.live !== false;
    const address = { shareId: share.id, cardId, slot, live };
    const state = canvas?.states?.[cardId];

    if (live && state?.status === 'error' && liveFailureKind(state) === 'moved') {
        return { ...address, lost: true };
    }

    const reference = live ? (canvas?.served ?? share.served)?.[cardId] : undefined;

    return reference ? { ...address, pin: servedPin(reference) } : address;
};

const dataQuery = (
    { format, bundle }: CardDataOptions,
    shared?: Pick<SharedCardAddress, 'slot' | 'pin'>,
): string =>
    String(
        new URLSearchParams({
            ...(shared ? { slot: String(shared.slot) } : {}),
            format,
            bundle: String(bundle),
            ...(shared?.pin
                ? {
                      component_id: shared.pin.card.component_id,
                      revision: String(shared.pin.card.revision),
                      spec_id: shared.pin.frame.spec_id,
                      content_version: shared.pin.frame.content_version,
                  }
                : {}),
        }),
    );

/** The site's proxy URL for one revision's rows. */
export const cardDataUrl = (ref: CardRef, options: CardDataOptions): string =>
    `${
        COMPONENT_ID.test(ref.component_id)
            ? `/api/studio/components/${ref.component_id}/revisions/${ref.revision}/data`
            : componentDataPath(ref.component_id, ref.revision)
    }?${dataQuery(options)}`;

/** The share route for the rows a shared card's slot serves, on the card
 *  and frame of `pin` when the address names one. With `name`, the route
 *  names the file `name` with the format's extension. */
export const sharedCardDataUrl = (
    { shareId, cardId, slot, pin }: SharedCardAddress,
    options: CardDataOptions,
    name?: string,
): string =>
    `/api/share/${encodeURIComponent(shareId)}/cards/${encodeURIComponent(cardId)}/data?${dataQuery(options, { slot, pin })}${name ? `&name=${encodeURIComponent(name)}` : ''}`;

/** A shared card's download choices on a share or Library page before the
 *  reader picks any: a bare CSV, so the hydrated link names the pinned CSV
 *  the server-rendered link names. */
export const PINNED_FIRST_CHOICE: CardDataOptions = { format: 'csv', bundle: false };

/** The address a shared card's Download link on a page fetches for the file
 *  `options` name: the page's pinned CSV (`csvHref`) for a bare CSV, and
 *  otherwise the share's data route on the same card, frame and slot. With
 *  `fileBase`, that route names the file `fileBase` with the format's
 *  extension; without it, the route names the file itself. Both answer a
 *  plain GET with the file as an attachment, so the browser downloads it
 *  from the link. */
export const pinnedDownloadHref = (
    {
        csvHref,
        shared,
        fileBase,
    }: { csvHref: string; shared: SharedCardAddress; fileBase?: string },
    options: CardDataOptions,
): string =>
    options.format === 'csv' && !options.bundle
        ? csvHref
        : sharedCardDataUrl(shared, options, fileBase);

/** The export route the proxy forwards to; `search` is the caller's query
 *  string, passed as it came. */
export const componentDataTarget = (
    base: string,
    componentId: string,
    revision: string,
    search: string,
): string => `${base}${componentDataPath(componentId, revision)}${search}`;

/** The name a `Content-Disposition: attachment; filename="…"` header gives,
 *  or `fallback` when it gives none. */
export const attachmentName = (header: string | null, fallback: string): string =>
    header?.match(/filename="([^"]+)"/)?.[1] ?? fallback;

const UNAVAILABLE = 'The data behind this card is no longer available.';

const UNMATCHED = 'The file did not match the card, so it was not served.';

// The export route's refusals, in the user's terms. One with two sentences
// asks for a retry (`retry`) only where one can succeed.
const REFUSALS: Record<string, string | { retry: string; final: string }> = {
    // The site's proxy counts a day's downloads, by address among others.
    allowance_exhausted: "Today's downloads from this network are used up. Try again tomorrow.",
    not_found: 'This card has no rows to download.',
    frame_unavailable: UNAVAILABLE,
    request_invalid:
        "This card's data cannot be written as Excel. Download it as CSV or Parquet instead.",
    internal_error: { retry: `${UNMATCHED} Try again later.`, final: UNMATCHED },
    backend_timeout: 'The data took too long to prepare. Try again.',
};

// A pinned frame the slot has stopped serving. A live share's page draws
// the slot's newest frame after a reload, so its sentence offers one. A
// snapshot's frame, and the frame a Studio card's own export names, have no
// newer version to reload into.
const STALE_CODES = new Set(['frame_expired', 'frame_not_served']);
const STALE_LIVE =
    "This version of the card's data is no longer available. Reload the page for the newest data.";

/** What a refusal's sentence depends on beside its code: whether the card is
 *  on a live share, and whether a retry can outlive the refusal
 *  (refusalRetryable), as it can a call that got no whole answer. */
type RefusalContext = { live?: boolean; retryable?: boolean };

/** The sentence shown when a card's download fails, by refusal code. A
 *  code with no sentence of its own asks for a retry only where one can
 *  succeed. */
export const cardDownloadMessage = (
    code: string | null,
    { live = false, retryable = true }: RefusalContext = {},
): string => {
    if (code && STALE_CODES.has(code)) {
        return live ? STALE_LIVE : UNAVAILABLE;
    }

    // A live card draws a corrected version once there is one. Any other card
    // stands on one fixed version.
    if (code === VERSION_WITHDRAWN) {
        return live ? WITHDRAWN_TEXT : THIS_VERSION_WITHDRAWN;
    }

    const sentence = (code && REFUSALS[code]) || {
        retry: 'Download unavailable right now. Try again.',
        final: "This card's data cannot be made into a file.",
    };

    return typeof sentence === 'string' ? sentence : sentence[retryable ? 'retry' : 'final'];
};

/** A refused download, with the route's machine-readable code. */
export class CardDownloadError extends Error {
    readonly code: string | null;

    constructor(code: string | null, context: RefusalContext = {}) {
        super(cardDownloadMessage(code, context));
        this.name = 'CardDownloadError';
        this.code = code;
    }
}

const extensionOf = ({ format, bundle }: CardDataOptions): string => (bundle ? 'zip' : format);

/**
 * Fetch a card's rows as a file: the rows of revision `ref`, or, when
 * `shared` names the card on a share, the rows its slot serves. The file is
 * read whole, since a card is capped at 24 series of 500 points or 2,000
 * table rows. Any answer but a served file throws `CardDownloadError`, so a
 * refusal's body cannot be saved as the file. A body that stops before its
 * end, as a streamed share file does when the connection drops, throws one
 * with no code, the failure a retry can outlive. The file is named as the
 * answer's `Content-Disposition` names it. With `fileBase`, a shared card's
 * route names the file `fileBase` with the format's extension, as a Library
 * card's Download link names it (`pinnedDownloadHref`).
 */
export const fetchCardData = async (
    ref: CardRef,
    options: CardDataOptions,
    {
        shared,
        signal,
        fileBase,
    }: { shared?: SharedCardAddress | null; signal?: AbortSignal; fileBase?: string } = {},
): Promise<{ blob: Blob; fileName: string }> => {
    const res = await fetch(
        shared ? sharedCardDataUrl(shared, options, fileBase) : cardDataUrl(ref, options),
        {
            signal,
        },
    );

    if (!res.ok) {
        const body = namedWithdrawal(
            (await res.json().catch(() => null)) as Record<string, unknown> | null,
        );

        throw new CardDownloadError(typeof body?.['code'] === 'string' ? body['code'] : null, {
            live: shared?.live ?? false,
            retryable: refusalRetryable(body, res.status),
        });
    }

    let blob: Blob;

    try {
        blob = await res.blob();
    } catch (error) {
        if (signal?.aborted) {
            throw error;
        }

        throw new CardDownloadError(null, { live: shared?.live ?? false });
    }

    return {
        blob,
        fileName: attachmentName(
            res.headers.get('content-disposition'),
            `${ref.component_id}.r${ref.revision}.${extensionOf(options)}`,
        ),
    };
};
