/**
 * The stat card's height in grid cells: the rounding its measured fit uses (`contentRows`), and the
 * estimate a placeholder starts at (`keyNumberRows`).
 *
 * Every px figure is at the 20 px design cell (a 16 px root) and mirrors `Card.module.scss` at
 * desktop width. A change to one changes the other. The phone stylesheet shrinks the padding, the
 * gaps and the number, so there a card can land a row shorter than its placeholder.
 *
 * A card never lands taller than its placeholder for its title. A caption or a source that wraps, a
 * caution or a note makes it taller. The user's note is in neither estimate.
 */

import type { CardInfo } from '../chat/widgets.ts';
import { footPx } from './footFit.ts';
import { CARD_INSET, CELL_PX, headPx } from './tableFit.ts';
import { wrappedLines } from './textFit.ts';

/** CardChrome.module.scss states the same width as $stat-narrow-below. A change to one changes the
 *  other. */
export const KEY_NUMBER_ONE_LINE_W = 18;

// .cardStat: 20 px between the head, the face and the foot, and the title no wider than 280 px.
const STAT_GAP = 20;
const STAT_TITLE_MAX = 280;

// .keyFace: the number at 28 px, line height 0.95, then 6 px, then the caption at 12 px, line
// height 1.3.
const FIGURE_PX = 28 * 0.95 + 6;
const CAPTION_TYPE = 12;
const CAPTION_LINE = CAPTION_TYPE * 1.3;

/** A fifth of a cell of slack falls inside the card's bottom padding. */
export const contentRows = (px: number, cell: number): number =>
    Math.max(1, Math.ceil(px / cell - 0.2));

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
