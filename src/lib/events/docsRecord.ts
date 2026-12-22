// When the docs' client hooks record an event, and against which page. No
// path-alias imports, so src/lib/test/events-browser.test.ts runs it under
// plain node.

/**
 * Whether to record `docs.search` for the last answered query. An opened
 * result always records. Otherwise a query records once, and not while the box
 * holds a newer one, whose answer is still loading. An emptied box (`typed` is
 * '') still records the last answer.
 */
export const shouldRecordSearch = ({
    answered,
    recorded,
    typed,
    opened,
}: {
    answered: string;
    recorded: string | null;
    typed: string;
    opened: boolean;
}): boolean => opened || (recorded !== answered && (typed === '' || typed === answered));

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
