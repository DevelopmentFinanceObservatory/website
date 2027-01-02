import type { SlotPin } from '../chat/apisShares.ts';
import type { ReadView } from './liveCards.ts';

/*
 * An embed (/embed/<id>) framed by one of the site's own pages that draws
 * the embed's foot itself, the Library's artifact page (LibraryArtifact's
 * ArtifactEmbed). The page asks for it with `?foot=host`, and the embed
 * keeps its live strip until the page answers a handshake. The embed posts
 * `dfo:embed-foot`, with the line the strip shows, the strip's height and
 * whether it can photograph its card. The page draws that line under the
 * frame and answers `dfo:embed-foot-ack`, and only then does the embed hide
 * the strip. The page also names, in `?pin=`, the frame it served for each
 * live card, so the embed draws the card its data table and download show
 * (`readEmbedView` in slotCards). A pinned card whose frame the slot no
 * longer serves shows as moved on, with a reload, since the page's table and
 * download beside it hold the pinned frame's values (`PinPolicy` `hold`). The page asks for the picture with `dfo:embed-image-request`,
 * and the embed writes the PNG (lib/studio/cardImage) and answers
 * `dfo:embed-image-result`. Both sides post only to the site's own origin
 * and read only messages from it. A third-party page that frames an embed,
 * with or without the query, gets none of these messages and sends no ack
 * the embed accepts, so the strip stays, as it does on a direct visit.
 */

/** The query that has an embed leave its foot to the page framing it. */
export const EMBED_FOOT_PARAM = 'foot';
export const EMBED_FOOT_HOST = 'host';

/** The query that names the frame a live card of the embed is drawn on,
 *  once per card (`embedPinValue`). */
export const EMBED_PIN_PARAM = 'pin';

// The separator of a `pin` value's five parts. Each part is
// percent-encoded (`encodeURIComponent`), which always escapes a comma, so
// no part can hold one.
const PIN_SEPARATOR = ',';

// One `pin` value: the page card id, then the four values of its pin,
// `card,component_id,revision,spec_id,content_version`. A canvas at the
// live card cap keeps its embed URL a few KiB long, well under the request
// header limit its Referer counts against.
const embedPinValue = (cardId: string, { card, frame }: SlotPin): string =>
    [cardId, card.component_id, String(card.revision), frame.spec_id, frame.content_version]
        .map(encodeURIComponent)
        .join(PIN_SEPARATOR);

/** The embed of share `id` for a page of the site that draws its foot, with
 *  each live card `pins` names drawn on its pin, the frame the page served. */
export const hostEmbedPath = (id: string, pins: Record<string, SlotPin> = {}): string => {
    const query = new URLSearchParams({ [EMBED_FOOT_PARAM]: EMBED_FOOT_HOST });

    for (const [cardId, pin] of Object.entries(pins)) {
        query.append(EMBED_PIN_PARAM, embedPinValue(cardId, pin));
    }

    return `/embed/${encodeURIComponent(id)}?${query}`;
};

/** The pin of each live card whose download `charts` carry, by page card id,
 *  for `hostEmbedPath`, so the embed draws the frame the download serves. */
export const embedPinsOf = (
    charts: readonly {
        download: { shared: { cardId: string; live: boolean; pin?: SlotPin } } | null;
    }[],
): Record<string, SlotPin> =>
    Object.fromEntries(
        charts.flatMap(({ download }) =>
            download?.shared.live && download.shared.pin
                ? [[download.shared.cardId, download.shared.pin]]
                : [],
        ),
    );

// One part of a `pin` value, decoded, or null when it is empty or not
// percent-encoded text.
const pinPart = (part: string): string | null => {
    try {
        return decodeURIComponent(part) || null;
    } catch {
        return null;
    }
};

// One `pin` value as `[cardId, pin]`, or null when it is not one.
const readEmbedPin = (value: string): [string, SlotPin] | null => {
    const parts = value.split(PIN_SEPARATOR);

    if (parts.length !== 5) {
        return null;
    }

    const [cardId, componentId, revisionText, specId, contentVersion] = parts.map(pinPart);
    const revision = Number(revisionText);

    return cardId &&
        componentId &&
        specId &&
        contentVersion &&
        revisionText === String(revision) &&
        Number.isSafeInteger(revision) &&
        revision >= 1
        ? [
              cardId,
              {
                  card: { component_id: componentId, revision },
                  frame: { spec_id: specId, content_version: contentVersion },
              },
          ]
        : null;
};

/** The pins an embed's `pin` query names, by page card id. A value that is
 *  not a whole pin is left out, so its card is drawn live. */
export const embedPinsOfQuery = (values: string | string[] | undefined): Record<string, SlotPin> =>
    Object.fromEntries(
        (typeof values === 'string' ? [values] : (values ?? [])).flatMap((value) => {
            const pin = readEmbedPin(value);

            return pin ? [pin] : [];
        }),
    );

/** `view` with the pin `pins` names for each of a live share's cards that a
 *  slot draws and the server left held (`SharedView.pins`), so the browser
 *  asks the refresh route for the card on its pin. A card the server drew
 *  (`drawn`) is named by the card it was drawn from (`SharedView.served`),
 *  and a card it found unreadable (`unreadable`) or moved on (`lost`) takes
 *  no pin. A snapshot keeps the pins its record names. */
export const withEmbedPins = (view: ReadView, pins: Record<string, SlotPin>): ReadView => {
    const named = Object.entries(pins).filter(
        ([cardId]) =>
            Object.hasOwn(view.slots, cardId) &&
            !view.drawn.includes(cardId) &&
            !view.unreadable.includes(cardId) &&
            !view.lost.includes(cardId),
    );

    return view.live && named.length
        ? { ...view, pins: { ...view.pins, ...Object.fromEntries(named) } }
        : view;
};

export const EMBED_FOOT_MESSAGE = 'dfo:embed-foot';
export const EMBED_FOOT_ACK = 'dfo:embed-foot-ack';
export const EMBED_IMAGE_REQUEST = 'dfo:embed-image-request';
export const EMBED_IMAGE_RESULT = 'dfo:embed-image-result';

/** The embed's foot. `note` is the live line, null for a snapshot or a
 *  canvas with no data card, and `stale` whether it says the data may not be
 *  the latest. `strip` is the height in CSS pixels of the strip
 *  that draws the line at the embed's foot on any other page, 0 without one.
 *  `image` says whether Download image can photograph its card. `revision`
 *  is the revision of the share record the embed read when a card the page
 *  pinned shows as moved on (`SharedView.lost`), else null; the page reloads
 *  at it (`withShareRevision`). */
export type EmbedFoot = {
    note: string | null;
    stale: boolean;
    strip: number;
    image: boolean;
    revision: number | null;
};

/** The query a Library artifact page reads the revision of its share's
 *  record from: one an embed it framed read when it found a card moved on
 *  (`EmbedFoot.revision`). The page then pins its cards from a share entry
 *  no older (`cachedShareCards`), so a reload shows the current cards. */
export const SHARE_REVISION_PARAM = 'share_revision';

// Whether `value` is a share record revision.
const isRevision = (value: unknown): value is number =>
    typeof value === 'number' && Number.isSafeInteger(value) && value >= 1;

/** The revision a `share_revision` query names, or 0 for none or a value
 *  that is not one. */
export const shareRevisionOfQuery = (value: string | string[] | undefined): number => {
    const revision = typeof value === 'string' ? Number(value) : 0;

    return value === String(revision) && isRevision(revision) ? revision : 0;
};

/** `href`, an absolute address, with `revision` as its `share_revision`. */
export const withShareRevision = (href: string, revision: number): string => {
    const url = new URL(href);

    url.searchParams.set(SHARE_REVISION_PARAM, String(revision));

    return url.href;
};

const typed = (data: unknown, type: string): Record<string, unknown> | null =>
    typeof data === 'object' && data !== null && (data as Record<string, unknown>)['type'] === type
        ? (data as Record<string, unknown>)
        : null;

export const embedFootMessage = (foot: EmbedFoot) => ({ type: EMBED_FOOT_MESSAGE, ...foot });

/** The foot a message carries, or null when it is not a well-formed foot. */
export const readEmbedFoot = (data: unknown): EmbedFoot | null => {
    const message = typed(data, EMBED_FOOT_MESSAGE);
    const note = message?.['note'];
    const stale = message?.['stale'] ?? false;
    const strip = message?.['strip'];
    const image = message?.['image'];
    const revision = message?.['revision'] ?? null;

    return message &&
        (note === null || typeof note === 'string') &&
        typeof stale === 'boolean' &&
        typeof strip === 'number' &&
        Number.isFinite(strip) &&
        strip >= 0 &&
        typeof image === 'boolean' &&
        (revision === null || isRevision(revision))
        ? { note, stale, strip, image, revision }
        : null;
};

/** The page's answer to a foot, after which the embed hides its strip. */
export const embedFootAck = () => ({ type: EMBED_FOOT_ACK });

export const isEmbedFootAck = (data: unknown): boolean => typed(data, EMBED_FOOT_ACK) !== null;

export const embedImageRequest = () => ({ type: EMBED_IMAGE_REQUEST });

export const isEmbedImageRequest = (data: unknown): boolean =>
    typed(data, EMBED_IMAGE_REQUEST) !== null;

export const embedImageResult = (ok: boolean) => ({ type: EMBED_IMAGE_RESULT, ok });

/** Whether the picture was written, or null when the message is no result. */
export const readEmbedImageResult = (data: unknown): boolean | null => {
    const ok = typed(data, EMBED_IMAGE_RESULT)?.['ok'];

    return typeof ok === 'boolean' ? ok : null;
};
