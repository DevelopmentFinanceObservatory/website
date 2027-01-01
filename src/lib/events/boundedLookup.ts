// No db or server-only imports, so a test can run it under plain node.

/** How long an event waits on one session or share-owner read. The database pool has few
 *  connections, so a stalled pool would otherwise hold the event forever. */
export const LOOKUP_TIMEOUT_MS = 500;

export const boundedLookup = async <T>(
    lookup: () => Promise<T>,
    fallback: T,
    label: string,
    timeoutMs: number = LOOKUP_TIMEOUT_MS,
): Promise<T> => {
    let timer: ReturnType<typeof setTimeout> | undefined;

    const timedOut = new Promise<T>((resolve) => {
        timer = setTimeout(() => {
            console.warn(`${label}: no answer within ${timeoutMs} ms`);
            resolve(fallback);
        }, timeoutMs);
    });

    const answered = Promise.resolve()
        .then(lookup)
        .catch((error: unknown) => {
            console.warn(`${label} failed`, error);
            return fallback;
        });

    try {
        return await Promise.race([answered, timedOut]);
    } finally {
        clearTimeout(timer);
    }
};
