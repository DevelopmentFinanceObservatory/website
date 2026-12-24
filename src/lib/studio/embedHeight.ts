/*
 * The height an embed (/embed/<id>) asks its host page for. The embed
 * measures its content's natural height: the height it takes with nothing
 * stretching it to fill the frame. It posts that height to its parent when
 * the content overflows the frame, and when the content falls more than
 * EMBED_HEIGHT_SLACK below the height it last posted, so a host that follows
 * it grows and shrinks with the content. A content that fits and has posted
 * nothing stays silent, so the host's own height holds. The host asks for
 * the height when it mounts and when the frame loads, and the embed answers
 * with the last height it posted, or with the height its content needs when
 * it overflows. The site's own pages that frame an embed (LibraryArtifact's
 * EmbedFrame) and the host script copied embed code loads
 * (lib/studio/embedScript) hold the height to EMBED_HEIGHT_RANGE and keep
 * the frame's starting height as the floor.
 */

/** The `type` of the message an embed posts to its parent. */
export const EMBED_HEIGHT_MESSAGE = 'dfo:embed-height';

/** The `type` of the message a host posts to its embed to ask for the height. */
export const EMBED_HEIGHT_REQUEST = 'dfo:embed-height-request';

export type EmbedHeightMessage = { type: typeof EMBED_HEIGHT_MESSAGE; height: number };

/** The range a host page holds a requested height to, in CSS pixels. A
 *  taller canvas pans inside the frame at the maximum. */
export const EMBED_HEIGHT_RANGE = { min: 240, max: 1600 };

/**
 * The frame height the embed's content takes. `contentBottom` is the bottom
 * edge of the content, measured from the top of the scroll container's
 * content with nothing stretching it; `boxHeight` is that container's used
 * height, read in the same fractional units. `viewportHeight` is the
 * frame's, which also holds what sits outside the container (the live
 * strip). The result depends on the frame's height only through the content
 * and what sits outside the container: content that fills its container
 * (`contentBottom` equal to `boxHeight`) gives the frame's own height, and
 * content with a height of its own gives the same height in any frame. The
 * container's rounded `clientHeight` would add up to a pixel of phantom
 * overflow to a container of fractional height, and its scrollbars, which a
 * frame too short for the content shows, would add their width.
 *
 * `contentMin` is the least height, from the same top, that content which
 * fills its container needs: a chart card's chrome (head, legend, foot) and
 * its flattest plot. Such content measures as tall as any container, so the
 * content's bottom is held at `contentMin`, and a frame shorter than that
 * asks for the height that gives it.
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
 * What a one-card embed draws, which decides how its height is measured. A
 * `chart` fills its container and holds its content to the chart's least
 * height (`contentMin` above); a `table` grows with its rows and a
 * `key_number` with the lines its text wraps to, so the embed lifts the card's
 * height to measure either; anything else (a text card) measures as laid out. `kind` is the card's kind and `view` the
 * view it is drawn in (layout's resolveCardView, null for a card with no
 * chart form), so a chart shown as a table measures as a table and a table
 * shown as a chart as a chart.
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

/** How far, in CSS pixels, the content must fall below the height last
 *  posted before the embed posts a smaller one. A table card's natural
 *  height moves by a pixel as its frame's height changes, and without the
 *  slack each smaller frame asks for one a pixel smaller again. */
export const EMBED_HEIGHT_SLACK = 2;

/**
 * The height to post, or null when there is nothing to say: the natural
 * height when the content overflows the frame, or when it is more than
 * EMBED_HEIGHT_SLACK below the height last posted (`sent`, null before the
 * first).
 */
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

/** Whether a message is a host's request for the embed's height. */
export const isEmbedHeightRequest = (data: unknown): boolean =>
    typeof data === 'object' &&
    data !== null &&
    (data as Record<string, unknown>)['type'] === EMBED_HEIGHT_REQUEST;

/** The height a message asks for, or null when it is not an embed height
 *  message with a finite, positive height. */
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

/** A requested height held to EMBED_HEIGHT_RANGE, in whole pixels. */
export const clampEmbedHeight = (height: number): number =>
    Math.round(Math.min(EMBED_HEIGHT_RANGE.max, Math.max(EMBED_HEIGHT_RANGE.min, height)));

/**
 * The frame height copied embed code gives the frame: the content's natural
 * height plus `strip`, the live strip the embed draws on another page, held
 * to EMBED_HEIGHT_RANGE as one total. The height the embed posts there holds
 * the strip too, and the host script holds it to the same range, so the
 * frame never resizes shorter than its pasted height.
 */
export const embedCodeHeight = ({ content, strip }: { content: number; strip: number }): number =>
    clampEmbedHeight(content + strip);
