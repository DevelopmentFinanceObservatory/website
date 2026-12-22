// Relative .ts imports, so the node test runner loads this module as it is.
import type { Glide } from './board.ts';
import type { Rect } from './layout.ts';

/** The view move an outline made: the scroll it left, the columns the rows
 *  wrapped at, when it went, and the glide that carried it. */
type Move = { from: number; cols: number; at: number; glide: Glide };

type Outline = Pick<Rect, 'col' | 'row'> & { mark: number; expected: boolean };

/** Whether a placeholder of the batch `fresh` is drawn by the element that drew
 *  an expected card's outline in `before`, the placeholders last drawn, and
 *  stands at the corner it stood at. */
export const takesOutline = (fresh: readonly Outline[], before: readonly Outline[]): boolean =>
    before.some(
        (old) =>
            old.expected &&
            fresh.some(
                ({ mark, col, row }) => mark === old.mark && col === old.col && row === old.row,
            ),
    );

/**
 * What a turn's outlines did to the view, until the turn ends: an expected
 * card's (`expected` while it stands), and the batches that take its place.
 * The scroll the first of them left is the way back, which stands while the
 * view is where they put it. Turn numbers repeat from one conversation to the
 * next, so an outline counts only on the board it stood on: `board` is the
 * saved layout the canvas opened with, a new object for each conversation.
 */
export const createOutlineView = () => {
    let outline: { turn: number; board: unknown; expected: boolean; move: Move | null } | null =
        null;

    // What turn `turn`'s outlines did on `board`.
    const of = (turn: number, board: unknown) =>
        outline?.turn === turn && outline.board === board ? outline : null;

    return {
        /** Turn `turn`'s outline stands and its turn looks for data. */
        stand: (turn: number, board: unknown) => {
            outline = { turn, board, expected: true, move: of(turn, board)?.move ?? null };
        },
        /** The turn's outline sent the view to itself. One that moved the view
         *  on from where an earlier one had put it keeps that one's way back,
         *  unless the reader has used the canvas since (`readerAt`). */
        moved: (move: Move, readerAt: number) => {
            if (!outline) return;

            const last = outline.move;
            const on = last && readerAt < last.at && last.cols === move.cols && last.glide.holds();

            outline.move = on ? { ...move, from: last.from } : move;
        },
        /** The reader jumped to a card, so the view is theirs. */
        jumped: () => {
            if (outline?.move) {
                outline.move = {
                    ...outline.move,
                    glide: { ...outline.move.glide, holds: () => false },
                };
            }
        },
        /** A batch of turn `turn` came. Whether the view went to the expected
         *  card's outline it replaces, which leaves the view where it is while
         *  the batch stands at the outline's corner (takesOutline). */
        replaced: (turn: number, board: unknown): boolean => {
            const was = of(turn, board);
            const move = was?.move ?? null;

            outline = { turn, board, expected: false, move };

            return !!was?.expected && !!move && Math.abs(move.glide.top() - move.from) >= 1;
        },
        /** Turn `turn` ended or paused. The scroll to go back to, or null
         *  when a card of the turn landed (`drew`), its outlines moved
         *  nothing, the reader has used the canvas since (`readerAt`),
         *  something else has moved the view, or the rows have rewrapped, since
         *  `from` then shows other cards. A pause on a plan leaves the plan's
         *  outline standing (`waits`), and the way back with it. */
        ended: (
            turn: number,
            board: unknown,
            {
                drew,
                waits,
                readerAt,
                cols,
            }: { drew: boolean; waits: boolean; readerAt: number; cols: number },
        ): number | null => {
            const move = of(turn, board)?.move;

            if (waits && !drew) return null;
            if (outline?.turn === turn || outline?.board !== board) outline = null;

            return move && !drew && readerAt < move.at && cols === move.cols && move.glide.holds()
                ? move.from
                : null;
        },
    };
};
