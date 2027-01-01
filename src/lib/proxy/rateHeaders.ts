/** No `server-only` import, so node:test loads it. */
import type { Verdict } from './limitCounter';

export type RateVerdict = Verdict;

export const rateHeaders = (verdict: RateVerdict): Record<string, string> => ({
    'X-RateLimit-Limit': String(verdict.limit),
    'X-RateLimit-Remaining': String(verdict.remaining),
    'X-RateLimit-Reset': String(verdict.reset),
});
