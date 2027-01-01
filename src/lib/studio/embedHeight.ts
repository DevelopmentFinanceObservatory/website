/*
 * The height an embed (/embed/<id>) asks its host page for. The embed posts its content's natural
 * height when the content overflows the frame, and when it falls more than EMBED_HEIGHT_SLACK below
 * the height last posted. Content that fits and has posted nothing stays silent, so the host's
 * height applies. Hosts hold the height to EMBED_HEIGHT_RANGE and keep the frame's starting height
 * as the floor.
 */

export const EMBED_HEIGHT_MESSAGE = 'dfo:embed-height';

export const EMBED_HEIGHT_REQUEST = 'dfo:embed-height-request';

export type EmbedHeightMessage = { type: typeof EMBED_HEIGHT_MESSAGE; height: number };

/** In CSS pixels. A taller canvas pans inside the frame at the maximum. */
export const EMBED_HEIGHT_RANGE = { min: 240, max: 1600 };

/**
 * The frame height the embed's content takes. `contentBottom` is measured from the top of the
 * scroll container's content with nothing stretching it, and `boxHeight` in the same fractional
 * units: the rounded `clientHeight` would add up to a pixel of phantom overflow, and its scrollbars
 * would add their width.
 *
 * Content that fills its container measures as tall as any container, so its bottom is held at
 * `contentMin`, the least height a chart card needs for its chrome and flattest plot.
 */
export const naturalEmbedHeight = ({
    contentBottom,
    boxHeight,
    viewportHeight,
    contentMin = 0,
}: {
    contentBottom: number;
    boxHeight: number;
    viewportHeight: number;
    contentMin?: number;
}): number => Math.ceil(viewportHeight + (Math.max(contentBottom, contentMin) - boxHeight));

/**
 * What a one-card embed draws, which decides how its height is measured: a `chart` fills its
 * container, the embed lifts the card's height to measure a `table` or a `key_number`, and anything
 * else measures as laid out. A chart shown as a table measures as a table, and the reverse.
 */
export const embedContentOf = ({
    kind,
    view,
}: {
    kind: 'chart' | 'table' | 'key_number' | 'text';
    view: 'chart-bar' | 'chart-line' | 'chart-table' | null;
}): 'chart' | 'table' | 'key_number' | 'other' => {
    if (kind === 'key_number') {
        return kind;
    }

    if (kind === 'text') {
        return 'other';
    }

    if (view === 'chart-table' || (view === null && kind === 'table')) {
        return 'table';
    }

    return view === null ? 'other' : 'chart';
};

/** A table card's natural height moves by a pixel as its frame's height changes, and without the
 *  slack each smaller frame asks for one a pixel smaller again. */
export const EMBED_HEIGHT_SLACK = 2;

/** The height to post, or null when there is nothing to say. `sent` is the height last posted. */
export const embedHeightToSend = ({
    natural,
    viewportHeight,
    sent,
}: {
    natural: number;
    viewportHeight: number;
    sent: number | null;
}): number | null => {
    if (natural === sent) {
        return null;
    }

    return natural > viewportHeight || (sent !== null && natural < sent - EMBED_HEIGHT_SLACK)
        ? natural
        : null;
};

export const embedHeightMessage = (height: number): EmbedHeightMessage => ({
    type: EMBED_HEIGHT_MESSAGE,
    height,
});

export const embedHeightRequest = (): { type: typeof EMBED_HEIGHT_REQUEST } => ({
    type: EMBED_HEIGHT_REQUEST,
});

export const isEmbedHeightRequest = (data: unknown): boolean =>
    typeof data === 'object' &&
    data !== null &&
    (data as Record<string, unknown>)['type'] === EMBED_HEIGHT_REQUEST;

export const readEmbedHeight = (data: unknown): number | null => {
    if (typeof data !== 'object' || data === null) {
        return null;
    }

    const { type, height } = data as Record<string, unknown>;

    if (type !== EMBED_HEIGHT_MESSAGE || typeof height !== 'number') {
        return null;
    }

    return Number.isFinite(height) && height > 0 ? height : null;
};

export const clampEmbedHeight = (height: number): number =>
    Math.round(Math.min(EMBED_HEIGHT_RANGE.max, Math.max(EMBED_HEIGHT_RANGE.min, height)));

/**
 * The frame height copied embed code gives the frame. The height the embed posts on another page
 * includes the live strip, and the host script holds that total to EMBED_HEIGHT_RANGE, so this does
 * the same and the frame never resizes shorter than its pasted height.
 */
export const embedCodeHeight = ({ content, strip }: { content: number; strip: number }): number =>
    clampEmbedHeight(content + strip);
