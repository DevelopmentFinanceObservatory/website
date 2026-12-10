/** How a bounded wait for the docs corpus load ended. */
export type DocsWarmupOutcome = 'loaded' | 'failed' | 'timed out';

/**
 * Waits for `load` to settle, for at most `waitMs`, and logs a warning when
 * it rejects or outlasts the wait. It never rejects, and the load carries on
 * after a timeout.
 */
export const awaitDocsWarmup = async (
    load: () => Promise<unknown>,
    waitMs: number,
): Promise<DocsWarmupOutcome> => {
    const settled = load().then(
        () => 'loaded' as const,
        (error: unknown) => {
            console.warn(error instanceof Error ? error.message : String(error));

            return 'failed' as const;
        },
    );
    let timer: ReturnType<typeof setTimeout> | undefined;
    const outcome = await Promise.race([
        settled,
        new Promise<'timed out'>((resolve) => {
            timer = setTimeout(() => resolve('timed out'), waitMs);
        }),
    ]);

    clearTimeout(timer);

    if (outcome === 'timed out') {
        console.warn(
            `The docs corpus did not load within ${waitMs / 1000} s of startup; the server starts and the load continues.`,
        );
    }

    return outcome;
};
