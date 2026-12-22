/**
 * The stat card's height in grid cells: the rounding its measured fit uses
 * (`contentRows`, which KeyNumberCard calls), and the estimate a placeholder
 * starts at (`keyNumberRows`), from its title, caption and source. A
 * placeholder has the announced title alone.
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
 *   one-line foot. A caption that wraps, a source that leaves no room beside
 *   it for the Built with mark, or a left-out line makes the card taller by
 *   the rows those lines take, which the card's own estimate counts. A note
 *   grows the card too and is in neither estimate. A card with no caption
 *   lands up to a row shorter.
 */

import { type CardInfo, sourceLine } from '../chat/widgets.ts';
import { faceCaveatsOf } from './liveCards.ts';
import { CARD_INSET, CELL_PX, headPx, textWidth, wrappedLines } from './tableFit.ts';

/** The width in cells from which a key number's foot holds its Built with
 *  mark beside the source. Under it the mark may drop to a line of its own.
 *  The stylesheet states the same width as $stat-narrow-below in
 *  CardChrome.module.scss. A change to one changes the other. */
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

// .chrome: the source at 11 px, line height 1.35, after a 10 px icon and 6 px.
// The mark is "Built with" at 8 px, 4 px, and a logo 26 px wide in the shape
// of logo.svg. It stands 10 px from the source, or 6 px under it.
const SOURCE_TYPE = 11;
const SOURCE_LINE = SOURCE_TYPE * 1.35;
const SOURCE_ICON = 10 + 6;
const MARK_GAP = 10;
const MARK_ROW_GAP = 6;
const MARK_HEIGHT = (26 * 22) / 58;
const markWidth = () => textWidth('Built with', 300, 8) + 4 + 26;

// .leftOut: 12 px at line height 1.3, 8 px above the source, its count 6 px
// after it.
const LEFT_OUT_TYPE = 12;
const LEFT_OUT_LINE = LEFT_OUT_TYPE * 1.3;
const LEFT_OUT_GAP = 8;
const LEFT_OUT_MORE_GAP = 6;

/** A card's foot in px: what the data leaves out, the source, and the mark
 *  beside the source or under it. `narrow` is a stat card under
 *  KEY_NUMBER_ONE_LINE_W, and any other card cuts the left-out line and the
 *  source under it to one line each. */
export const footPx = (info: CardInfo | undefined, inner: number, narrow: boolean): number => {
    const credit = info ? sourceLine(info) : null;
    const more = credit?.more ? ` +${credit.more} more` : '';
    const text = credit ? `${credit.first ?? credit.lead}${more}` : '';
    const leftOut = faceCaveatsOf(info);
    const beside = inner - MARK_GAP - markWidth();
    const drops = narrow && SOURCE_ICON + textWidth(text, 300, SOURCE_TYPE) > beside;
    const linesIn = (room: number) =>
        Math.max(1, wrappedLines(text, room - SOURCE_ICON, 300, SOURCE_TYPE, 'anywhere'));
    const bar = drops
        ? linesIn(inner) * SOURCE_LINE + MARK_ROW_GAP + MARK_HEIGHT
        : (leftOut.length ? 1 : linesIn(beside)) * SOURCE_LINE;

    if (!leftOut.length) {
        return bar;
    }

    const count =
        leftOut.length > 1
            ? LEFT_OUT_MORE_GAP + textWidth(`+${leftOut.length - 1} more`, 300, LEFT_OUT_TYPE)
            : 0;
    const lines = narrow
        ? wrappedLines(leftOut[0], inner - count, 300, LEFT_OUT_TYPE, 'anywhere')
        : 1;

    return lines * LEFT_OUT_LINE + LEFT_OUT_GAP + bar;
};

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
        footPx(info, inner, widthCells < KEY_NUMBER_ONE_LINE_W);

    return contentRows(px, CELL_PX);
};
