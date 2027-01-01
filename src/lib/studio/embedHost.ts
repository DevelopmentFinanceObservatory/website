import type { SlotPin } from '../chat/apisShares.ts';
import type { ReadView } from './liveCards.ts';

/*
 * An embed (/embed/<id>) framed by the Library's artifact page, which draws the embed's foot
 * itself. The page asks for it with `?foot=host`, and the embed hides its live strip only once the
 * page has answered `dfo:embed-foot` with `dfo:embed-foot-ack`. Both sides post only to the site's
 * origin and read only messages from it, so on a third-party page, with or without the query, the
 * strip stays.
 *
 * The page names in `?pin=` the frame it served for each live card, so the embed draws the card its
 * data table and download show. A pinned card whose frame the slot no longer serves shows as moved
 * on, with a reload (`PinPolicy` `hold`).
 */

export const EMBED_FOOT_PARAM = 'foot';
export const EMBED_FOOT_HOST = 'host';

export const EMBED_PIN_PARAM = 'pin';

const PIN_SEPARATOR = ',';

// `cardId,component_id,revision,spec_id,content_version`. At the live card cap the embed URL stays
// a few KiB long, well under the request header limit its Referer counts against.
const embedPinValue = (cardId: string, { card, frame }: SlotPin): string =>
    [cardId, card.component_id, String(card.revision), frame.spec_id, frame.content_version]
        .map(encodeURIComponent)
        .join(PIN_SEPARATOR);

export const hostEmbedPath = (id: string, pins: Record<string, SlotPin> = {}): string => {
    const query = new URLSearchParams({ [EMBED_FOOT_PARAM]: EMBED_FOOT_HOST });

    for (const [cardId, pin] of Object.entries(pins)) {
        query.append(EMBED_PIN_PARAM, embedPinValue(cardId, pin));
    }

    return `/embed/${encodeURIComponent(id)}?${query}`;
};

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

const pinPart = (part: string): string | null => {
    try {
        return decodeURIComponent(part) || null;
    } catch {
        return null;
    }
};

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

export const embedPinsOfQuery = (values: string | string[] | undefined): Record<string, SlotPin> =>
    Object.fromEntries(
        (typeof values === 'string' ? [values] : (values ?? [])).flatMap((value) => {
            const pin = readEmbedPin(value);

            return pin ? [pin] : [];
        }),
    );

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

/** `note` is null for a snapshot or a canvas with no data card. `strip` is the height in CSS pixels
 *  of the strip that draws the line on any other page. `revision` is that of the share record the
 *  embed read when a pinned card shows as moved on, else null; the page reloads at it
 *  (`withShareRevision`). */
export type EmbedFoot = {
    note: string | null;
    stale: boolean;
    strip: number;
    image: boolean;
    revision: number | null;
};

/** The page pins its cards from a share entry no older than this revision (`cachedShareCards`), so
 *  a reload shows the current cards. */
export const SHARE_REVISION_PARAM = 'share_revision';

const isRevision = (value: unknown): value is number =>
    typeof value === 'number' && Number.isSafeInteger(value) && value >= 1;

export const shareRevisionOfQuery = (value: string | string[] | undefined): number => {
    const revision = typeof value === 'string' ? Number(value) : 0;

    return value === String(revision) && isRevision(revision) ? revision : 0;
};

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

export const embedFootAck = () => ({ type: EMBED_FOOT_ACK });

export const isEmbedFootAck = (data: unknown): boolean => typed(data, EMBED_FOOT_ACK) !== null;

export const embedImageRequest = () => ({ type: EMBED_IMAGE_REQUEST });

export const isEmbedImageRequest = (data: unknown): boolean =>
    typed(data, EMBED_IMAGE_REQUEST) !== null;

export const embedImageResult = (ok: boolean) => ({ type: EMBED_IMAGE_RESULT, ok });

export const readEmbedImageResult = (data: unknown): boolean | null => {
    const ok = typed(data, EMBED_IMAGE_RESULT)?.['ok'];

    return typeof ok === 'boolean' ? ok : null;
};
