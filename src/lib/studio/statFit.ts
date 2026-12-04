/**
 * The stat card's height in grid cells: the rounding its measured fit uses
 * (`contentRows`, which KeyNumberCard calls), and the estimate a placeholder
 * reserves before the card arrives (`keyNumberRows`), which knows only the
 * announced title.
 *
 * Every px figure is at the 20 px design cell (a 16 px root), as the card's
 * rem sizes are, and mirrors `Card.module.scss` and `CardChrome.module.scss`
 * at desktop width. A change to one changes the other. The phone stylesheet
 * shrinks the padding, the gaps and the number, so there a card can land
 * a row shorter than its placeholder.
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
 *   one-line foot. A caption or source line that wraps, a left-out line or a
 *   note grow the card by the rows those lines take, and a card with no
 *   caption lands up to a row shorter.
 */

import { CARD_INSET, CELL_PX, headPx } from './tableFit.ts';

// .cardStat: 20 px between the head, the face and the foot, and the title no
// wider than 280 px.
const STAT_GAP = 20;
const STAT_TITLE_MAX = 280;

// .keyFace: the number at 28 px, line height 0.95, then 6 px, then one
// caption line at 12 px, line height 1.3.
const FACE_PX = 28 * 0.95 + 6 + 12 * 1.3;

// .chrome: one source line at 11 px, line height 1.35.
const FOOT_PX = 11 * 1.35;

/** The whole cells `px` of content takes at `cell` px a cell. A fifth of a
 *  cell of slack falls inside the card's bottom padding. */
export const contentRows = (px: number, cell: number): number =>
    Math.max(1, Math.ceil(px / cell - 0.2));

/** The rows a stat card titled `title` takes at `widthCells` wide, with a
 *  one-line caption and a one-line foot. */
export const keyNumberRows = ({
    title,
    widthCells,
}: {
    title: string;
    widthCells: number;
}): number => {
    const inner = widthCells * CELL_PX - CARD_INSET;
    const px =
        CARD_INSET + headPx(title, inner, STAT_TITLE_MAX) + STAT_GAP + FACE_PX + STAT_GAP + FOOT_PX;

    return contentRows(px, CELL_PX);
};
