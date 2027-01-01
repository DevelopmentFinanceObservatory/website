/**
 * The card the session panel shows, as the canvas last drew it. `reserved` is whether the columns
 * keep room for a closed panel.
 */
type Held = { id: string | null; cols: number; beside: boolean; reserved: boolean };

/**
 * When the view goes to the card the session panel shows: once the rows are at rest after the card
 * is picked, and again after each later rewrap. Anything the reader does on the canvas after the
 * pick ends its reveals.
 */
export const createHeldReveal = () => {
    let last: Held = { id: null, cols: 0, beside: false, reserved: false };
    // `leaves` is the columns a panel that opened with the hold is about to replace, since the
    // width has yet to change when it opens.
    let hold: { at: number; leaves: number | null } | null = null;
    let due = false;

    return {
        drawn: (held: Held, at: number): boolean => {
            const was = last;

            last = held;

            if (held.id === null) {
                hold = null;

                return false;
            }

            if (held.id !== was.id) {
                const opens = held.beside && !was.beside && !was.reserved;

                hold = { at, leaves: opens ? held.cols : null };
                due = true;

                return true;
            }

            if (hold && (held.cols !== was.cols || !held.beside)) hold.leaves = null;
            if (held.cols !== was.cols) due = true;

            return false;
        },
        jumped: () => {
            hold = null;
        },
        /**
         * Whether to reveal the held card now, which spends the reveal. It goes ahead without rows
         * `atRest` once it has `waited` long enough.
         */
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
