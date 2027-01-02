/**
 * The stat card's height in grid cells: the rounding its measured fit uses
 * (`contentRows`, which KeyNumberCard calls), and the estimate a placeholder
 * starts at (`keyNumberRows`), from its title, caption and source. A
 * placeholder has the announced title alone.
 *
 * Every px figure is at the 20 px design cell (a 16 px root), as the card's
 * rem sizes are, and mirrors `Card.module.scss` at desktop width. A change to
 * one changes the other. The phone stylesheet shrinks the padding, the gaps
 * and the number, so there a card can land a row shorter than its
 * placeholder.
 *
 * How far a card may move on arrival from the placeholder that held its
 * place:
 *
 * - The title moves it by no row. The placeholder wraps the announced title
 *   with the head rule a table card's estimate uses (`headPx`). The advance
 *   widths leave out kerning and letter-spacing, so a title within a few px
 *   of its width can count a line the browser saves, and the card lands a
 *   row shorter. It never lands taller for its title.
 * - The placeholder reserves one line of caption under the number and a
 *   one-line foot. A caption or a source that wraps, a caution or a note,
 *   makes the card taller by the rows those lines take, which the card's own
 *   estimate counts (`footPx`). A note grows the card too and is in neither
 *   estimate. A card with no caption lands up to a row shorter.
 */

import type { CardInfo } from '../chat/widgets.ts';
import { footPx } from './footFit.ts';
import { CARD_INSET, CELL_PX, headPx } from './tableFit.ts';
import { wrappedLines } from './textFit.ts';

/** The width in cells from which a key number keeps its line of notes to one
 *  line. Under it the line wraps. The stylesheet states the same width as
 *  $stat-narrow-below in CardChrome.module.scss. A change to one changes the
 *  other. */
export const KEY_NUMBER_ONE_LINE_W = 18;

// .cardStat: 20 px between the head, the face and the foot, and the title no
// wider than 280 px.
const STAT_GAP = 20;
const STAT_TITLE_MAX = 280;

// .keyFace: the number at 28 px, line height 0.95, then 6 px, then the
// caption at 12 px, line height 1.3.
const FIGURE_PX = 28 * 0.95 + 6;
const CAPTION_TYPE = 12;
const CAPTION_LINE = CAPTION_TYPE * 1.3;

/** The whole cells `px` of content takes at `cell` px a cell. A fifth of a
 *  cell of slack falls inside the card's bottom padding. */
export const contentRows = (px: number, cell: number): number =>
    Math.max(1, Math.ceil(px / cell - 0.2));

/** The rows a stat card titled `title` takes at `widthCells` wide, with its
 *  caption and foot wrapped there. Without `caption` and `info`, as for a
 *  placeholder, each takes one line. */
export const keyNumberRows = ({
    title,
    widthCells,
    caption = '',
    info,
}: {
    title: string;
    widthCells: number;
    caption?: string;
    info?: CardInfo;
}): number => {
    const inner = widthCells * CELL_PX - CARD_INSET;
    const captionLines = Math.max(1, wrappedLines(caption, inner, 300, CAPTION_TYPE));
    const px =
        CARD_INSET +
        headPx(title, inner, STAT_TITLE_MAX) +
        STAT_GAP +
        FIGURE_PX +
        captionLines * CAPTION_LINE +
        STAT_GAP +
        footPx(info, inner, { leftOutWraps: widthCells < KEY_NUMBER_ONE_LINE_W });

    return contentRows(px, CELL_PX);
};
