import 'server-only';

import { counterDb } from '@/lib/db';

import { limiterBucket } from './caller';
import {
    admitHit,
    countHit,
    DAY_S,
    isDailyStage,
    pruneCounters,
    refundHit,
    type Admission,
    type AdmissionPlan,
    type AdmissionStage,
    type CounterDb,
} from './limitCounter';
import { admitInMemory, createFallbackCounter, type FallbackCounter } from './limitFallback';
import type { RateVerdict } from './rateHeaders';

/**
 * Rate limits for the platform proxy: fixed windows counted in Postgres (./limitCounter), shared by
 * every instance. An IPv6 address is counted by its /64 (see limiterBucket). src/lib/proxy/access
 * says which counts a call spends.
 *
 * A count runs on a small separate pool (`counterDb`), which gives up after 400 ms in Postgres, 500
 * ms in the client, or 2 s waiting for a connection. A count that fails is made in memory instead
 * (./limitFallback), so a burst is held near its limit on each instance while the database is slow,
 * and the proxy stays available.
 *
 * The daily quota is the account's, so deleting a key and making another does not start the count
 * again.
 */
/** In seconds. The key pages show it too. */
export const WINDOW_S = Number(process.env.RATE_LIMIT_WINDOW_S) || 60;

// A per-minute counter lives at most this long past its window.
const PRUNE_EVERY_MS = 5 * 60 * 1000;

export const LIMITS = {
    api: Number(process.env.RATE_LIMIT_API) || 120,
    pin: Number(process.env.RATE_LIMIT_PIN) || 10,
    // Above the 'api' default on purpose. Claude, ChatGPT and Gemini call from the vendor's
    // addresses, so one address can have many users, and a 429 reaches such a user as a failed
    // connection. 300 a minute is the refill of one harness instance's tool-call bucket (5 a
    // second), which stays the ceiling on total spend.
    mcp: Number(process.env.RATE_LIMIT_MCP) || 300,
    // Counted apart from the call a preflight clears, so it never spends that call's allowance.
    // Generous because a preflight goes upstream with no body and no credentials, and finite so
    // that preflights cannot flood dfo-apis.
    preflight: Number(process.env.RATE_LIMIT_PREFLIGHT) || 600,
} as const;

/** Per window, for an address's calls with no valid visitor token, while visitor limits are on. */
export const COOKIELESS_LIMIT = Number(process.env.RATE_LIMIT_API_ANON) || 20;

export const BACKSTOP_LIMIT = Number(process.env.RATE_LIMIT_API_BACKSTOP) || 240;

/** A whole number of 0 or more, where 0 turns the cap off. Anything else is `fallback`. */
export const dailyAllowance = (raw: string | undefined, fallback: number): number => {
    const value = raw?.trim() ? Number(raw) : Number.NaN;

    return Number.isInteger(value) && value >= 0 ? value : fallback;
};

export const ANONYMOUS_DAILY_LIMIT = dailyAllowance(process.env.RATE_LIMIT_ANON_DAILY_API, 1_000);

export const ADDRESS_DAILY_LIMIT = dailyAllowance(
    process.env.RATE_LIMIT_ANON_DAILY_ADDRESS_API,
    5_000,
);

export const KEYED_LIMIT = Number(process.env.RATE_LIMIT_KEYED) || 600;

export const ACCOUNT_DAILY_LIMIT = Number(process.env.API_KEY_DAILY_LIMIT) || 10_000;

export type Surface = keyof typeof LIMITS;

export type Limiter = {
    /** `callerKey` is the limiter bucket of an address (limiterBucket) or `acct:<account id>`. */
    hitKey(surface: Surface, callerKey: string, limit: number): Promise<RateVerdict>;
    admit(plan: AdmissionPlan): Promise<Admission>;
    hitDaily(counterKey: string, limit: number): Promise<RateVerdict>;
    /** The in-memory count gives it back too, so a fallback goes on from the refunded count. */
    refundDaily(counterKey: string): Promise<void>;
};

/** The Postgres or Node code on the error or on a cause (`57014`), else its class. */
export const errorCode = (error: unknown): string => {
    for (let at: unknown = error; at instanceof Error; at = at.cause) {
        const { code } = at as { code?: unknown };

        if (typeof code === 'string' && code) {
            return code;
        }
    }

    return error instanceof Error ? error.constructor.name : typeof error;
};

export const createLimiter = (
    db: CounterDb,
    {
        windowS = WINDOW_S,
        fallback = createFallbackCounter(windowS),
        dailyFallback = createFallbackCounter(DAY_S),
        warn = console.warn,
        prune = true,
    }: {
        windowS?: number;
        fallback?: FallbackCounter;
        dailyFallback?: FallbackCounter;
        warn?: (message: string, error: string) => void;
        prune?: boolean;
    } = {},
): Limiter => {
    let lastPrune = 0;

    // The Studio's counters included, since every Studio call passes here too.
    const pruneOften = (): void => {
        if (prune && Date.now() - lastPrune > PRUNE_EVERY_MS) {
            lastPrune = Date.now();
            pruneCounters(db).catch((error) => warn('limit counters not pruned', errorCode(error)));
        }
    };

    const fallbackOf = (stage: AdmissionStage): FallbackCounter =>
        isDailyStage(stage) ? dailyFallback : fallback;

    const count = async (
        counter: FallbackCounter,
        key: string,
        limit: number,
        window: number,
    ): Promise<RateVerdict> => {
        pruneOften();

        try {
            const sentAt = Date.now();
            const verdict = await countHit(db, key, limit, window);

            counter.record(key, verdict, sentAt);

            return verdict;
        } catch (error) {
            warn('rate limit unavailable, counting in memory', errorCode(error));

            return counter.hit(key, limit);
        }
    };

    const admit = async (plan: AdmissionPlan): Promise<Admission> => {
        pruneOften();

        try {
            const sentAt = Date.now();
            const admission = await admitHit(db, plan, windowS);

            for (const [stage, verdict] of Object.entries(admission.verdicts) as [
                AdmissionStage,
                RateVerdict,
            ][]) {
                fallbackOf(stage).record(plan[stage]!.key, verdict, sentAt);
            }

            return admission;
        } catch (error) {
            warn('rate limit unavailable, counting in memory', errorCode(error));

            return admitInMemory(plan, { minute: fallback, day: dailyFallback });
        }
    };

    return {
        hitKey: (surface, callerKey, limit) =>
            count(fallback, `${surface}:${callerKey}`, limit, windowS),
        admit,
        hitDaily: (counterKey, limit) => count(dailyFallback, counterKey, limit, DAY_S),
        refundDaily: async (counterKey) => {
            dailyFallback.refund(counterKey);

            try {
                await refundHit(db, counterKey, DAY_S);
            } catch (error) {
                warn('daily count not refunded', errorCode(error));
            }
        },
    };
};

const limiter = createLimiter(counterDb);

export const hitKey = (surface: Surface, callerKey: string, limit: number): Promise<RateVerdict> =>
    limiter.hitKey(surface, callerKey, limit);

export const hit = (
    surface: Surface,
    ip: string,
    limit: number = LIMITS[surface],
): Promise<RateVerdict> => hitKey(surface, limiterBucket(ip), limit);

export const admit = (plan: AdmissionPlan): Promise<Admission> => limiter.admit(plan);

export const hitDaily = (counterKey: string, limit: number): Promise<RateVerdict> =>
    limiter.hitDaily(counterKey, limit);

export const refundDaily = (counterKey: string): Promise<void> => limiter.refundDaily(counterKey);
