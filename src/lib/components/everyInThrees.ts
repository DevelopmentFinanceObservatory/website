// A page's reads count against the one allowance every visitor shares.
const CONCURRENCY = 3;

/**
 * Whether every one of `items` passes `check`, run three at a time. The first that fails or throws
 * ends the checks: no more start, and the signal those under way were given aborts. An aborted
 * `signal` starts no more either, which counts as a failure while items are left.
 */
export const everyInThrees = async <Item>(
    items: readonly Item[],
    signal: AbortSignal | undefined,
    check: (item: Item, index: number, signal: AbortSignal) => Promise<boolean>,
): Promise<boolean> => {
    const ended = new AbortController();
    const bounded = AbortSignal.any([ended.signal, ...(signal ? [signal] : [])]);

    for (let start = 0; start < items.length; start += CONCURRENCY) {
        if (bounded.aborted) return false;

        const passed = await Promise.all(
            items.slice(start, start + CONCURRENCY).map(async (item, at) => {
                try {
                    const pass = await check(item, start + at, bounded);

                    if (!pass) ended.abort();

                    return pass;
                } catch (error) {
                    // Cut short by the check that failed first, which gives the answer.
                    if (ended.signal.aborted) return false;

                    ended.abort();
                    throw error;
                }
            }),
        );

        if (passed.includes(false)) return false;
    }

    return true;
};
