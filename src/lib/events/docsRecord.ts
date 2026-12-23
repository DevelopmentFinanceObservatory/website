// When the docs' client hooks record an event, and against which page. No
// path-alias imports, so src/lib/test/events-browser.test.ts runs it under
// plain node.

/** How long an answer stays on screen before its search counts. */
export const SEARCH_STANDS_MS = 1000;

/** Call `run` after `ms`; the returned function cancels it. */
export type Schedule = (run: () => void, ms: number) => () => void;

const withTimeout: Schedule = (run, ms) => {
    const timer = setTimeout(run, ms);

    return () => clearTimeout(timer);
};

export type OpenedResult = { url: string; rank: number };

/**
 * When a docs search is recorded: its answer has stood on screen for
 * SEARCH_STANDS_MS, or one of its results is opened. `keyOf` names an answer,
 * and one with the key of the last recorded is that answer, fetched again or
 * not. An opened result always records, with `repeat` when its answer already
 * has: the rows without `repeat` count the searches.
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
        /**
         * `answer` is on screen on `page`. Call the returned function when it
         * leaves the screen.
         */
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
 * Run `copy` and record its outcome against the page it started on, read
 * before the wait because the reader may navigate while it runs. Rejects as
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
