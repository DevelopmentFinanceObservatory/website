/**
 * Download Data for a Studio card. A card's own rows come from the
 * site's Studio export route. It returns every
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

import type { CardRef, FrameRef, Widget } from '../chat/widgets.ts';
import { COMPONENT_ID } from '../components/paths.ts';
import { pause } from '../pause.ts';
import { refusalRetryable } from '../search/refusalRetryable.ts';
import { DATASET_FORMATS, type DatasetFormat } from '../search/searchClient.ts';
import { BUNDLE_FORMAT, FILE_WAIT_MS } from '../search/versionRequest.ts';
import {
    namedWithdrawal,
    THIS_VERSION_WITHDRAWN,
    VERSION_WITHDRAWN,
    WITHDRAWN_TEXT,
} from '../search/withdrawn.ts';
import { type ServedCard, servedPin } from '../share/servedCard.ts';
import { type LiveCardState, liveFailureKind } from './liveCards.ts';

export type CardDataOptions = { format: DatasetFormat; bundle: boolean };

/** The file a card's data route is asked for, a bundled CSV by default, or null for a query it does
 *  not take. */
export const cardDataOptionsOf = (query: URLSearchParams): CardDataOptions | null => {
    const format = DATASET_FORMATS.find(({ id }) => id === (query.get('format') ?? 'csv'))?.id;
    const bundle = query.get('bundle') ?? 'true';

    return format &&
        ['true', 'false'].includes(bundle) &&
        query.size === Number(query.has('format')) + Number(query.has('bundle'))
        ? { format, bundle: bundle === 'true' }
        : null;
};

/** `options` as the card of `ref` can be served: the bundle of a dataset version holds its CSV, so any
 *  other format comes alone. The card of an old share or save has a bundle for every format. */
export const servedOptions = (
    ref: CardRef,
    { format, bundle }: CardDataOptions,
    shared: SharedCardAddress | null = null,
): CardDataOptions => ({
    format,
    bundle:
        bundle &&
        (shared !== null || !COMPONENT_ID.test(ref.component_id) || format === BUNDLE_FORMAT),
});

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
    `/api/studio/components/${encodeURIComponent(ref.component_id)}/revisions/${encodeURIComponent(String(ref.revision))}/data?${dataQuery(options)}`;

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

const NO_FILE = "This card's data cannot be made into a file.";

const UNMATCHED = 'The file did not match the card, so it was not served.';

// The export route's refusals, in the user's terms. One with two sentences
// asks for a retry (`retry`) only where one can succeed.
const REFUSALS: Record<string, string | { retry: string; final: string }> = {
    // The site's proxy counts a day's downloads, by address among others.
    allowance_exhausted: "Today's downloads from this network are used up. Try again tomorrow.",
    not_found: 'This card has no rows to download.',
    frame_unavailable: UNAVAILABLE,
    version_unknown: UNAVAILABLE,
    file_pending: 'This file is taking too long to prepare. Try again in a minute.',
    rate_limited: 'Too many requests. Try again in a minute.',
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

// The refusals of one format. The routes of old cards refuse as `request_invalid` a cell that Excel
// cannot hold.
const isFormatRefusal = (code: string | null, format: DatasetFormat | undefined): boolean =>
    code === 'format_unavailable' || (code === 'request_invalid' && format === 'xlsx');

/** What a refusal's sentence depends on beside its code: the format asked for,
 *  whether the card is on a live share, and whether a retry can outlive the refusal
 *  (refusalRetryable), as it can a call that got no whole answer. */
type RefusalContext = { format?: DatasetFormat; live?: boolean; retryable?: boolean };

/** The sentence shown when a card's download fails, by refusal code. A
 *  code with no sentence of its own asks for a retry only where one can
 *  succeed. */
export const cardDownloadMessage = (
    code: string | null,
    { format, live = false, retryable = true }: RefusalContext = {},
): string => {
    if (code && STALE_CODES.has(code)) {
        return live ? STALE_LIVE : UNAVAILABLE;
    }

    // A live card draws a corrected version once there is one. Any other card
    // stands on one fixed version.
    if (code === VERSION_WITHDRAWN) {
        return live ? WITHDRAWN_TEXT : THIS_VERSION_WITHDRAWN;
    }

    if (isFormatRefusal(code, format)) {
        const { label } = DATASET_FORMATS.find(({ id }) => id === format) ?? {};

        return label ? `This card's data has no ${label} file. Choose another format.` : NO_FILE;
    }

    const sentence = (code && REFUSALS[code]) || {
        retry: 'Download unavailable right now. Try again.',
        final: NO_FILE,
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

// The least time between two asks for a file, doubled after each.
const FIRST_SPACING_MS = 2_000;
const LAST_SPACING_MS = 16_000;

export type DataFile = { blob: Blob; fileName: string };

/**
 * Fetch the file at `url`, named as its `Content-Disposition` names it, else
 * `fallbackName`. Any answer but a served file throws `CardDownloadError`, so a
 * refusal's body cannot be saved as the file. A body that stops before its
 * end, as a streamed share file does when the connection drops, throws one
 * with no code, the failure a retry can outlive. A file still being written is
 * asked for again when the answer says it will be ready, and a call over the
 * rate limit when the limit resets, each time less often, since each call
 * counts, for FILE_WAIT_MS at most. An abort of `signal` ends that wait, and a file already on its way is
 * still served.
 */
export const fetchDataFile = async (
    url: string,
    {
        format,
        live = false,
        fallbackName,
        signal,
        sleep = pause,
        now = Date.now,
    }: {
        format: DatasetFormat;
        live?: boolean;
        fallbackName: string;
        signal?: AbortSignal;
        sleep?: typeof pause;
        now?: () => number;
    },
): Promise<DataFile> => {
    const until = now() + FILE_WAIT_MS;
    // /s/<id>/download words a refusal as text for any other client.
    const ask = () => fetch(url, { headers: { Accept: 'application/problem+json, */*' } });
    let res = await ask();
    let spacing = FIRST_SPACING_MS;

    while (!res.ok) {
        const body = namedWithdrawal(
            (await res.json().catch(() => null)) as Record<string, unknown> | null,
        );
        const code = typeof body?.['code'] === 'string' ? body['code'] : null;
        const wait = Number(res.headers.get('retry-after')) * 1000;

        if ((code === 'file_pending' || res.status === 429) && wait > 0 && now() + wait <= until) {
            await sleep(Math.max(wait, Math.min(spacing, until - now())), signal);
            spacing = Math.min(spacing * 2, LAST_SPACING_MS);
            res = await ask();
            continue;
        }

        throw new CardDownloadError(code, {
            format,
            live,
            retryable: refusalRetryable(body, res.status),
        });
    }

    let blob: Blob;

    try {
        blob = await res.blob();
    } catch {
        throw new CardDownloadError(null, { live });
    }

    return {
        blob,
        fileName: attachmentName(res.headers.get('content-disposition'), fallbackName),
    };
};

/** The name of a card's file whose answer gives none. */
export const cardFileName = (ref: CardRef, options: CardDataOptions): string =>
    `${ref.component_id}.r${ref.revision}.${options.bundle ? 'zip' : options.format}`;

/**
 * Fetch a card's rows as a file (fetchDataFile): the rows of revision `ref`,
 * or, when `shared` names the card on a share, the rows its slot serves. The
 * file is read whole, since a card is capped at 24 series of 500 points or
 * 2,000 table rows. With `fileBase`, a shared card's route names the file
 * `fileBase` with the format's extension, as a Library card's Download link
 * names it (`pinnedDownloadHref`).
 */
export const fetchCardData = (
    ref: CardRef,
    chosen: CardDataOptions,
    {
        shared = null,
        fileBase,
        ...wait
    }: {
        shared?: SharedCardAddress | null;
        fileBase?: string;
        signal?: AbortSignal;
        sleep?: typeof pause;
        now?: () => number;
    } = {},
): Promise<DataFile> => {
    const options = servedOptions(ref, chosen, shared);

    return fetchDataFile(
        shared ? sharedCardDataUrl(shared, options, fileBase) : cardDataUrl(ref, options),
        {
            ...wait,
            format: options.format,
            live: shared?.live,
            fallbackName: cardFileName(ref, options),
        },
    );
};
