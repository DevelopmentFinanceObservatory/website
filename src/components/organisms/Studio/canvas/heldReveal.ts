/** The card the session panel holds, as the canvas last drew it: its id, the
 *  columns the rows are committed to, whether the panel stands beside the
 *  canvas, and whether those columns keep room for a closed panel. */
type Held = { id: string | null; cols: number; beside: boolean; reserved: boolean };

/**
 * When the view goes to the card the session panel holds: once the rows are at
 * rest after the card is held, and again after each later rewrap, until the
 * reader uses the canvas. Anything the reader does after the hold ends its
 * reveals, however long after it the rows change.
 */
export const createHeldReveal = () => {
    let last: Held = { id: null, cols: 0, beside: false, reserved: false };
    // The standing hold: when it began, and the columns a panel that opened
    // with it is about to replace. The width has yet to move when it opens.
    let hold: { at: number; leaves: number | null } | null = null;
    let due = false;

    return {
        /** The canvas drew `held` at time `at`. Whether it is a newly held card. */
        drawn: (held: Held, at: number): boolean => {
            const was = last;

            last = held;

            if (held.id === null) {
                hold = null;

                return false;
            }

            if (held.id !== was.id) {
                // Columns that kept room for the panel stay as they are.
                const opens = held.beside && !was.beside && !was.reserved;

                hold = { at, leaves: opens ? held.cols : null };
                due = true;

                return true;
            }

            if (hold && (held.cols !== was.cols || !held.beside)) hold.leaves = null;
            if (held.cols !== was.cols) due = true;

            return false;
        },
        /** The reader jumped to another card, so the view is theirs. */
        jumped: () => {
            hold = null;
        },
        /** Whether to reveal the held card now, which spends the reveal. It
         *  waits for rows `atRest`, or goes on the rows there are once it has
         *  `waited` long enough. `readerAt` is when the reader last used the
         *  canvas, and `busy` whether a drag, a pan or a resize is running. */
        take: ({
            atRest,
            waited = false,
            readerAt,
            busy,
        }: {
            atRest: boolean;
            waited?: boolean;
            readerAt: number;
            busy: boolean;
        }): boolean => {
            if (!hold || !due) return false;
            if (!waited && (!atRest || hold.leaves === last.cols)) return false;

            due = false;

            return readerAt <= hold.at && !busy;
        },
    };
};
