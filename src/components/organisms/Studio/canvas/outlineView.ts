// Relative .ts imports, so the node test runner loads this module as it is.
import type { Glide } from './board.ts';
import type { Rect } from './layout.ts';

/** The view move an outline made: the scroll it left, the columns the rows
 *  wrapped at, when it went, and the glide that carried it. */
type Move = { from: number; cols: number; at: number; glide: Glide };

type Outline = Pick<Rect, 'col' | 'row'> & { turn: number; expected: boolean; leaving: boolean };

/** Whether a placeholder of the batch `fresh` stands at the corner the outline
 *  of its turn's expected card is leaving. */
export const takesOutline = (fresh: readonly Outline[], ghosts: readonly Outline[]): boolean =>
    ghosts.some(
        (old) =>
            old.leaving &&
            old.expected &&
            fresh.some(
                ({ turn, col, row }) => turn === old.turn && col === old.col && row === old.row,
            ),
    );

/**
 * What the outline of a turn's expected card did to the view, until a batch
 * takes the outline's place or the turn ends. Turn numbers repeat from one
 * conversation to the next, so an outline counts only on the board it stood
 * on: `board` is the saved layout the canvas opened with, a new object for
 * each conversation.
 */
export const createOutlineView = () => {
    let outline: { turn: number; board: unknown; move: Move | null } | null = null;

    // Ends the outline and returns it when it is turn `turn`'s on `board`.
    const take = (turn: number, board: unknown) => {
        if (outline && outline.board !== board) outline = null;
        if (outline?.turn !== turn) return null;

        const taken = outline;

        outline = null;

        return taken;
    };

    return {
        /** Turn `turn`'s outline stands and its turn looks for data. */
        stand: (turn: number, board: unknown) => {
            outline = { turn, board, move: null };
        },
        /** The outline sent the view to itself. */
        moved: (move: Move) => {
            if (outline) outline.move = move;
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
        /** A batch of turn `turn` came. Whether the view went to the outline
         *  it replaces, which leaves the view where it is while the batch
         *  stands at the outline's corner (takesOutline). */
        replaced: (turn: number, board: unknown): boolean => {
            const move = take(turn, board)?.move;

            return !!move && Math.abs(move.glide.top() - move.from) >= 1;
        },
        /** Turn `turn` ended or paused. The scroll to go back to, or null
         *  when the turn drew a card (`drew`), the outline moved nothing, the
         *  reader has used the canvas since (`readerAt`), something else has
         *  moved the view, or the rows have rewrapped, since `from` then
         *  shows other cards. */
        ended: (
            turn: number,
            board: unknown,
            { drew, readerAt, cols }: { drew: boolean; readerAt: number; cols: number },
        ): number | null => {
            const move = take(turn, board)?.move;

            return move && !drew && readerAt < move.at && cols === move.cols && move.glide.holds()
                ? move.from
                : null;
        },
    };
};
