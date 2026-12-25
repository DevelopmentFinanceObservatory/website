/**
 * The height of a card's foot before anything is laid out, the same on a
 * number, chart, and table card: its cautions, over the line of notes, over
 * the bar that holds the source beside the Built with mark. The user's note,
 * under the bar, is in no estimate.
 *
 * Every px figure is at the 20 px design cell (a 16 px root) and mirrors
 * `CardChrome.module.scss` and `BuiltWithMark.module.scss`. A change to one
 * changes the other.
 */

import { type CardInfo, sourceLine } from '../chat/widgets.ts';
import { faceTextOf } from './liveCards.ts';
import { textWidth, wrappedLines } from './textFit.ts';

// .chrome: the source at 11 px, line height 1.35, after a 10 px icon and 6 px,
// and 10 px clear of the mark. The mark is "Built with" at 8 px, 4 px, and a
// logo 26 px wide. It is shorter than one line of the source.
const SOURCE_TYPE = 11;
const SOURCE_LINE = SOURCE_TYPE * 1.35;
const SOURCE_ICON = 10 + 6;
const MARK_GAP = 10;
const markWidth = () => textWidth('Built with', 300, 8) + 4 + 26;

// .leftOut: 12 px at line height 1.3, 8 px above the source, its count 6 px
// after it.
const LEFT_OUT_TYPE = 12;
const LEFT_OUT_LINE = LEFT_OUT_TYPE * 1.3;
const LEFT_OUT_GAP = 8;
const LEFT_OUT_MORE_GAP = 6;
// .cautions: 4 px between two.
const CAUTION_GAP = 4;

/** A card's foot in px, `inner` px wide. The source takes every line its name
 *  and count wrap to beside the mark, and one line without `info`. A
 *  caution takes every line it wraps to. The line of notes is one, or with `leftOutWraps`, as on a narrow number
 *  card, as many as it needs. */
export const footPx = (
    info: CardInfo | null | undefined,
    inner: number,
    { leftOutWraps = false }: { leftOutWraps?: boolean } = {},
): number => {
    const credit = info ? sourceLine(info) : null;
    const more = credit?.more ? ` +${credit.more} more` : '';
    const text = credit ? `${credit.first ?? credit.lead}${more}` : '';
    const room = inner - SOURCE_ICON - MARK_GAP - markWidth();
    const bar = Math.max(1, wrappedLines(text, room, 300, SOURCE_TYPE, 'anywhere')) * SOURCE_LINE;
    const { cautions, notes } = faceTextOf(info);
    const wrapped = (line: string, width: number) =>
        wrappedLines(line, width, 300, LEFT_OUT_TYPE, 'anywhere') * LEFT_OUT_LINE;
    let px = bar;

    if (cautions.length > 0) {
        px +=
            cautions.reduce((sum, line) => sum + wrapped(line, inner), 0) +
            (cautions.length - 1) * CAUTION_GAP +
            LEFT_OUT_GAP;
    }

    if (notes.length > 0) {
        const count =
            notes.length > 1
                ? LEFT_OUT_MORE_GAP + textWidth(`+${notes.length - 1} more`, 300, LEFT_OUT_TYPE)
                : 0;

        px += (leftOutWraps ? wrapped(notes[0]!, inner - count) : LEFT_OUT_LINE) + LEFT_OUT_GAP;
    }

    return px;
};
