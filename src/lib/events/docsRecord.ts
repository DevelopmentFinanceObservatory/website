// No path-alias imports, so a test runs it under plain node.

export const SEARCH_STANDS_MS = 1000;

export type Schedule = (run: () => void, ms: number) => () => void;

const withTimeout: Schedule = (run, ms) => {
    const timer = setTimeout(run, ms);

    return () => clearTimeout(timer);
};

export type OpenedResult = { url: string; rank: number };

/**
 * A docs search is recorded once its answer has stood on screen for SEARCH_STANDS_MS, or one of its
 * results is opened. An opened result always records, with `repeat` when its answer already has, so
 * the rows without `repeat` count the searches.
 */
export const searchRecorder = <Answer>(
    keyOf: (answer: Answer) => string,
    send: (answer: Answer, page: string, repeat: boolean, opened?: OpenedResult) => void,
    schedule: Schedule = withTimeout,
) => {
    let last: string | undefined;
    let cancel = () => {};

    const record = (answer: Answer, page: string, opened?: OpenedResult) => {
        const key = keyOf(answer);
        const repeat = key === last;

        cancel();
        last = key;
        send(answer, page, repeat, opened);
    };

    return {
        shown: (answer: Answer, page: string): (() => void) => {
            cancel();
            cancel =
                keyOf(answer) === last
                    ? () => {}
                    : schedule(() => record(answer, page), SEARCH_STANDS_MS);

            return cancel;
        },
        opened: (answer: Answer, page: string, opened: OpenedResult) =>
            record(answer, page, opened),
    };
};

/**
 * The page is read before the wait, because the reader may navigate while `copy` runs. Rejects as
 * `copy` does.
 */
export const recordCopy = async (
    copy: () => Promise<void>,
    currentPage: () => string,
    record: (ok: boolean, page: string) => void,
): Promise<void> => {
    const page = currentPage();

    try {
        await copy();
    } catch (error) {
        record(false, page);
        throw error;
    }

    record(true, page);
};
