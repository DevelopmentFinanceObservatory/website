import type { RecordSlot, SlotPin } from '../chat/apisShares.ts';
import type { SharedView } from './liveCards.ts';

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
 * (`withEmbedPins`). The page asks for the picture with `dfo:embed-image-request`,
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

// One `pin` value: the page card id beside the four values of its pin, as
// JSON, so no id or frame value needs a separator it cannot hold.
const embedPinValue = (cardId: string, { card, frame }: SlotPin): string =>
    JSON.stringify({
        card: cardId,
        component_id: card.component_id,
        revision: card.revision,
        spec_id: frame.spec_id,
        content_version: frame.content_version,
    });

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

const text = (value: unknown): string | null =>
    typeof value === 'string' && value !== '' ? value : null;

// One `pin` value as `[cardId, pin]`, or null when it is not one.
const readEmbedPin = (value: string): [string, SlotPin] | null => {
    let parsed: unknown;

    try {
        parsed = JSON.parse(value);
    } catch {
        return null;
    }

    if (typeof parsed !== 'object' || parsed === null) {
        return null;
    }

    const fields = parsed as Record<string, unknown>;
    const cardId = text(fields['card']);
    const componentId = text(fields['component_id']);
    const revision = fields['revision'];
    const specId = text(fields['spec_id']);
    const contentVersion = text(fields['content_version']);

    return cardId &&
        componentId &&
        specId &&
        contentVersion &&
        typeof revision === 'number' &&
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

/** `view` with each card `pins` names drawn on its pin by the refresh route
 *  (`SharedView.pins`), for a live share's cards that a slot draws. A
 *  snapshot keeps the pins its record names. */
export const withEmbedPins = (view: SharedView, pins: Record<string, SlotPin>): SharedView => {
    const named = Object.entries(pins).filter(([cardId]) => Object.hasOwn(view.slots, cardId));

    return view.live && named.length
        ? { ...view, pins: { ...view.pins, ...Object.fromEntries(named) } }
        : view;
};

/** `slots`, a share record's slots, with each slot that draws a card `view`
 *  pins (`SharedView.pins`) holding the pin's card and frame, so a count of
 *  what the embed shows names the frames it draws. */
export const pinnedRecordSlots = (slots: readonly RecordSlot[], view: SharedView): RecordSlot[] => {
    const pinBySlot = new Map(
        Object.entries(view.pins ?? {}).flatMap(([cardId, pin]) => {
            const slot = view.slots[cardId];

            return slot === undefined ? [] : [[slot, pin] as const];
        }),
    );

    return slots.map((entry) => {
        const pin = pinBySlot.get(entry.slot);

        return pin ? { slot: entry.slot, card: { ...pin.card, frame: pin.frame } } : entry;
    });
};

export const EMBED_FOOT_MESSAGE = 'dfo:embed-foot';
export const EMBED_FOOT_ACK = 'dfo:embed-foot-ack';
export const EMBED_IMAGE_REQUEST = 'dfo:embed-image-request';
export const EMBED_IMAGE_RESULT = 'dfo:embed-image-result';

/** The embed's foot. `note` is the live line, null for a snapshot or a
 *  canvas with no data card. `strip` is the height in CSS pixels of the strip
 *  that draws the line at the embed's foot on any other page, 0 without one.
 *  `image` says whether Download image can photograph its card. */
export type EmbedFoot = { note: string | null; strip: number; image: boolean };

const typed = (data: unknown, type: string): Record<string, unknown> | null =>
    typeof data === 'object' && data !== null && (data as Record<string, unknown>)['type'] === type
        ? (data as Record<string, unknown>)
        : null;

export const embedFootMessage = (foot: EmbedFoot) => ({ type: EMBED_FOOT_MESSAGE, ...foot });

/** The foot a message carries, or null when it is not a well-formed foot. */
export const readEmbedFoot = (data: unknown): EmbedFoot | null => {
    const message = typed(data, EMBED_FOOT_MESSAGE);
    const note = message?.['note'];
    const strip = message?.['strip'];
    const image = message?.['image'];

    return message &&
        (note === null || typeof note === 'string') &&
        typeof strip === 'number' &&
        Number.isFinite(strip) &&
        strip >= 0 &&
        typeof image === 'boolean'
        ? { note, strip, image }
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
