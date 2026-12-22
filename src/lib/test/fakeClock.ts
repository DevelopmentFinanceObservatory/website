import { setImmediate } from 'node:timers/promises';
import type { TestContext } from 'node:test';

/**
 * Puts `setTimeout` and `AbortSignal.timeout` on one clock that stands still
 * outside `run`. `run` moves it 100 ms at a time until `pending` settles, and
 * gives its value with the milliseconds that passed. `after` answers `reply`
 * once `ms` have passed on that clock, or fails when `signal` aborts first.
 */
export const fakeClock = (t: TestContext) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    t.mock.method(AbortSignal, 'timeout', (ms: number) => {
        const ended = new AbortController();

        setTimeout(() => ended.abort(new DOMException('late', 'TimeoutError')), ms);

        return ended.signal;
    });

    return {
        after: (ms: number, reply: () => Response, signal?: AbortSignal | null) =>
            new Promise<Response>((resolve, reject) => {
                const fail = () => reject(signal?.reason);

                if (signal?.aborted) fail();
                signal?.addEventListener('abort', fail);
                setTimeout(() => resolve(reply()), ms);
            }),
        run: async <T>(pending: Promise<T>): Promise<{ value: T; elapsed: number }> => {
            let settled = false;
            let elapsed = 0;
            const done = () => {
                settled = true;
            };

            pending.then(done, done);

            for (;;) {
                for (let turn = 0; turn < 20 && !settled; turn += 1) await setImmediate();

                if (settled) return { value: await pending, elapsed };

                t.mock.timers.tick(100);
                elapsed += 100;
            }
        },
    };
};
