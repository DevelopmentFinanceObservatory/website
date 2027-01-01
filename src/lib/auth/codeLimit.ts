import { createHmac } from 'node:crypto';

import { limiterBucket } from '../proxy/caller.ts';
import { countHit, refundHit, type CounterDb } from '../proxy/limitCounter.ts';
import { inboxOf } from './inbox.ts';

/**
 * Per address, so nobody can flood one inbox, and per network, so one source cannot send codes to
 * many. A window is a clock hour, so up to twice a cap can pass across an hour boundary. Keys are
 * HMAC digests under the auth secret, so the table has no email address and no IP.
 */
export const CODE_LIMITS = {
    address: 5,
    /** One IPv4 address or one IPv6 /64. */
    network: 20,
    windowS: 60 * 60,
} as const;

export type CodeLimitKey = { key: string; max: number };

/**
 * Sends with no known client address share one network key, so a broken proxy setting caps them
 * together.
 */
export const codeLimitKeys = (
    secret: string,
    email: string,
    clientIp: string | null,
): CodeLimitKey[] => {
    const digest = (value: string) =>
        `sign-in-code:${createHmac('sha256', secret).update(value).digest('hex')}`;
    const network = clientIp ? limiterBucket(clientIp) : 'unknown';

    return [
        { key: digest(`address:${inboxOf(email)}`), max: CODE_LIMITS.address },
        { key: digest(`network:${network}`), max: CODE_LIMITS.network },
    ];
};

export type Allowance = { ok: true } | { ok: false; retryAfterS: number };

/**
 * A refused send gives back the hit on every key, so sends a capped network key refuses cannot use
 * up an inbox's cap.
 */
export const takeCodeAllowance = async (
    db: CounterDb,
    keys: CodeLimitKey[],
    windowS: number = CODE_LIMITS.windowS,
): Promise<Allowance> => {
    const verdicts = await Promise.all(keys.map(({ key, max }) => countHit(db, key, max, windowS)));
    const refused = verdicts.filter(({ allowed }) => !allowed);

    if (refused.length === 0) {
        return { ok: true };
    }

    await Promise.all(keys.map(({ key }) => refundHit(db, key, windowS)));

    return { ok: false, retryAfterS: Math.max(...refused.map(({ reset }) => reset)) };
};
