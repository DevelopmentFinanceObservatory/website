/** Resolves after `ms`, or rejects with the reason of `signal` once it aborts. */
export const pause = (ms: number, signal?: AbortSignal): Promise<void> =>
    new Promise((resolve, reject) => {
        if (signal?.aborted) {
            reject(signal.reason);

            return;
        }

        if (ms <= 0) {
            resolve();

            return;
        }

        const stop = () => {
            clearTimeout(timer);
            reject(signal?.reason);
        };
        const timer = setTimeout(() => {
            signal?.removeEventListener('abort', stop);
            resolve();
        }, ms);

        signal?.addEventListener('abort', stop, { once: true });
    });
