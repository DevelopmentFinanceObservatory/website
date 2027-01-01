/**
 * The text a streaming reply has received since the transcript last took it. The components that
 * draw the reply read it through useSyncExternalStore, so a delta re-renders those alone. The text
 * moves into the transcript only at a commit: `message.complete`, a pause, a Stop, or the turn's
 * end.
 *
 * A piece is appended under the number of the latest commit. A transcript drawn at commit `at`
 * therefore has every piece numbered below `at` and none numbered `at` or later, whichever of the
 * store and the transcript a render reads first.
 */
export type ReplyStore = {
    subscribe: (listener: () => void) => () => void;
    since: (turn: number, at: number) => string;
    turns: () => number[];
    append: (turn: number, at: number, text: string) => void;
    /** Drops the pieces numbered below `at`. No reader's text changes, so no listener hears of
     *  it. */
    prune: (at: number) => void;
};

export type ReplyStream = {
    store: ReplyStore;
    at: number;
};

type Piece = { turn: number; at: number; text: string };

export const createReplyStore = (): ReplyStore => {
    let pieces: Piece[] = [];
    const listeners = new Set<() => void>();

    return {
        subscribe: (listener) => {
            listeners.add(listener);

            return () => {
                listeners.delete(listener);
            };
        },
        since: (turn, at) =>
            pieces
                .filter((piece) => piece.turn === turn && piece.at >= at)
                .map((piece) => piece.text)
                .join(''),
        turns: () => [...new Set(pieces.map((piece) => piece.turn))],
        append: (turn, at, text) => {
            if (!text) {
                return;
            }

            const last = pieces.at(-1);

            pieces =
                last?.turn === turn && last.at === at
                    ? [...pieces.slice(0, -1), { ...last, text: last.text + text }]
                    : [...pieces, { turn, at, text }];
            listeners.forEach((listener) => listener());
        },
        prune: (at) => {
            pieces = pieces.filter((piece) => piece.at >= at);
        },
    };
};

export const streamedText = (
    stream: ReplyStream | undefined,
    turn: number,
    committed: string,
): string => (stream ? committed + stream.store.since(turn, stream.at) : committed);
