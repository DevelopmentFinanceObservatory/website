/**
 * An in-memory fixed-window count for one server instance, used when the shared count in Postgres
 * fails or is slow, so a burst is still held to its limit on each instance instead of passing
 * uncounted.
 *
 * Each shared count that succeeds is recorded here too, so a caller already refused in the window
 * stays refused when the database then fails. The shared count sent last is the one kept, a lower
 * one included, so a counter an operator resets is followed here.
 *
 * The memory is bounded. An evicted key starts over, which is as lenient as a fresh instance.
 */
import {
    countVerdict,
    GATE_STAGES,
    isDailyStage,
    readVerdict,
    TIER_STAGES,
    type Admission,
    type AdmissionPlan,
    type AdmissionStage,
    type Verdict,
} from './limitCounter.ts';

export const FALLBACK_MAX_KEYS = 10_000;

export type FallbackCounter = {
    hit(key: string, limit: number): Verdict;
    peek(key: string, limit: number): Verdict;
    /**
     * `sentAt` is when the shared count was sent, and the count is filed under that window. One
     * that crosses a boundary on its way back then lapses early, which errs lenient, and never
     * brings a spent allowance into a fresh window. A count sent after the one kept replaces it,
     * and one sent earlier only raises it.
     */
    record(key: string, verdict: Verdict, sentAt: number): void;
    /** A key from an earlier window, or at 0, is left alone. */
    refund(key: string): void;
    size(): number;
};

export const createFallbackCounter = (
    windowS: number,
    { now = Date.now, maxKeys = FALLBACK_MAX_KEYS }: { now?: () => number; maxKeys?: number } = {},
): FallbackCounter => {
    const windowMs = windowS * 1000;
    // `at` is the send time of the shared count recorded, or the time of a hit counted here.
    const counts = new Map<string, { window: number; count: number; at: number }>();

    // Re-inserted, so insertion order stays the order of last use.
    const store = (key: string, window: number, count: number, at: number): void => {
        counts.delete(key);

        if (counts.size >= maxKeys) {
            for (const [other, entry] of counts) {
                if (entry.window < window) {
                    counts.delete(other);
                }
            }
        }

        while (counts.size >= maxKeys) {
            counts.delete(counts.keys().next().value!);
        }

        counts.set(key, { window, count, at });
    };

    const reset = (at: number, window: number): number =>
        Math.max(1, Math.ceil(((window + 1) * windowMs - at) / 1000));

    return {
        hit(key, limit) {
            const at = now();
            const window = Math.floor(at / windowMs);
            const known = counts.get(key);
            const count = known && known.window === window ? known.count + 1 : 1;

            store(key, window, count, at);

            return countVerdict(count, limit, reset(at, window));
        },
        peek(key, limit) {
            const at = now();
            const window = Math.floor(at / windowMs);
            const known = counts.get(key);

            return readVerdict(
                known?.window === window ? known.count : 0,
                limit,
                reset(at, window),
            );
        },
        record(key, { allowed, limit, remaining }, sentAt) {
            const window = Math.floor(sentAt / windowMs);
            const known = counts.get(key);

            // A count from a window already over says nothing about this one.
            if (window < Math.floor(now() / windowMs) || (known && known.window > window)) {
                return;
            }

            // One past the limit is enough to keep refusing. Replies can arrive out of order, so
            // one sent no later than the count kept only raises it.
            const count = allowed ? limit - remaining : limit + 1;

            if (known?.window === window && known.at >= sentAt) {
                store(key, window, Math.max(known.count, count), known.at);
            } else {
                store(key, window, count, sentAt);
            }
        },
        refund(key) {
            const known = counts.get(key);

            if (known && known.window === Math.floor(now() / windowMs) && known.count > 0) {
                known.count -= 1;
            }
        },
        size: () => counts.size,
    };
};

export const admitInMemory = (
    plan: AdmissionPlan,
    { minute, day }: { minute: FallbackCounter; day: FallbackCounter },
): Admission => {
    const counterOf = (stage: AdmissionStage): FallbackCounter =>
        isDailyStage(stage) ? day : minute;
    const verdicts: Admission['verdicts'] = {};
    const settle = (stage: AdmissionStage, verdict: Verdict): boolean => {
        verdicts[stage] = verdict;

        return verdict.allowed;
    };

    for (const stage of GATE_STAGES) {
        const counter = plan[stage];

        if (counter && !settle(stage, counterOf(stage).peek(counter.key, counter.limit))) {
            return { refusedBy: stage, verdicts };
        }
    }

    for (const stage of [...TIER_STAGES, ...GATE_STAGES]) {
        const counter = plan[stage];

        if (counter && !settle(stage, counterOf(stage).hit(counter.key, counter.limit))) {
            return { refusedBy: stage, verdicts };
        }
    }

    return { refusedBy: null, verdicts };
};
