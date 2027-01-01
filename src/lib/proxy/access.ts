/**
 * Who a call to the platform proxy is, and whether it is within its allowance, decided before the
 * call goes upstream. Kept apart from `forward` so `node --test` can drive it with fakes.
 *
 * A keyed call spends the account's per-minute limit, then the key's daily cap, then the account's
 * daily quota, each only once the one before admits it. So a call the key's cap refuses leaves the
 * quota to the account's other keys, and a call the quota refuses gives its hit on the cap back.
 * Keyed calls never count against the address, so callers behind a shared address are not held to
 * its limit.
 *
 * A key's signed tag is checked first, so a made-up key is a 401 that costs no read and no count. A
 * key with a good tag that the store lacks counts as a cookieless call before its 401, since a
 * deleted key still has a good tag. When the store is unavailable, the call goes on as anonymous
 * and cookieless. A key on 'mcp' or 'pin', or with keys switched off, is ignored.
 *
 * An anonymous 'api' call counts against its visitor token, or else against its address's
 * cookieless count, which a call with a valid token never touches. Either way it also counts on the
 * address's backstop, the most an address gets however many tokens it mints. The same pair exists
 * per UTC day, with the address's ceiling as the daily backstop. An address over either refuses the
 * call before any count is written, so fresh visitor ids from it cost no rows. With visitor limits
 * off, and always on 'mcp' and 'pin', the per-minute count is the address's alone.
 *
 * On a 429, `tier` is the count the call was taken as and `scope` whose count refused it, so a
 * visitor refused by its address's backstop is tier `visitor`, scope `address`.
 */
import {
    conflictingKeysProblem,
    foreignTokenProblem,
    cookielessLimitedProblem,
    anonymousDailyProblem,
    dailyQuotaProblem,
    invalidKeyProblem,
    rateLimitedProblem,
    repeatedCredentialProblem,
} from './problem.ts';
import { readApiKey, readCredential } from './apiKey.ts';
import {
    accountDailyCounterKey,
    addressCounterKey,
    addressDailyCounterKey,
    backstopCounterKey,
    cookielessCounterKey,
    cookielessDailyCounterKey,
    isDailyStage,
    keyDailyCounterKey,
    visitorCounterKey,
    visitorDailyCounterKey,
    type Admission,
    type AdmissionPlan,
} from './limitCounter.ts';
import type { KeyVerifier, ValidKey } from './keyVerifier.ts';
import type { RateVerdict } from './rateHeaders.ts';
import type { Surface } from './rateLimit.ts';
import { rateHeaders } from './rateHeaders.ts';

/** Whose count a call spent. The request log reports it, and never the visitor id. */
export type LimitTier = 'key' | 'visitor' | 'address';

export type LimitScope = 'visitor' | 'address' | 'account' | 'key';

export const LIMIT_TIER_HEADER = 'x-dfo-limit-tier';

/**
 * Per window, `address` is for visitor limits off, `cookieless` for calls with no valid visitor
 * token, and `backstop` for all of an address's anonymous calls. Per UTC day, `daily` is a
 * visitor's or an address's cookieless calls, and `dailyAddress` all of an address's anonymous
 * calls. 0 is no daily cap.
 */
export type AnonymousLimits = {
    address: Record<Surface, number>;
    cookieless: number;
    backstop: number;
    daily: number;
    dailyAddress: number;
};

export type Identity = { kind: 'anonymous' } | { kind: 'keyed'; keyId: string; accountId: string };

export type KeyOutcome = 'allowed' | 'limited' | 'invalid' | 'forged' | 'unavailable';

/** `verdict` is set when a count ran, `outcome` when a key was looked at, `scope` on a 429. */
export type Access = {
    refusal?: Response;
    identity: Identity;
    verdict?: RateVerdict;
    outcome?: KeyOutcome;
    tier?: LimitTier;
    scope?: LimitScope;
};

export type AccessDeps = {
    verifier: KeyVerifier;
    tagValid: (key: string) => boolean;
    hitAddress: (surface: Surface, ip: string, limit: number) => Promise<RateVerdict>;
    admit: (plan: AdmissionPlan) => Promise<Admission>;
    anonymousLimits: AnonymousLimits;
    visitorLimits: () => boolean;
    visitor: (headers: Headers) => string | null;
    hitAccount: (surface: Surface, accountId: string, limit: number) => Promise<RateVerdict>;
    hitDaily: (counterKey: string, limit: number) => Promise<RateVerdict>;
    refundDaily: (counterKey: string) => Promise<void>;
    defaultLimit: number;
    defaultDailyLimit: number;
};

/** A read the edge cache answers never reaches the proxy, so it is not counted. */
export const honorsKeys = (surface: Surface | undefined): surface is 'api' => surface === 'api';

export const limitHeaders = ({ verdict, tier }: Access): Record<string, string> => ({
    ...(verdict ? rateHeaders(verdict) : {}),
    ...(tier ? { [LIMIT_TIER_HEADER]: tier } : {}),
});

const accountLimit = (key: ValidKey, defaultLimit: number): number => key.rateLimit ?? defaultLimit;

type KeyLimits = Pick<
    AccessDeps,
    'hitAccount' | 'hitDaily' | 'refundDaily' | 'defaultLimit' | 'defaultDailyLimit'
>;

const countAccount = async (deps: KeyLimits, surface: Surface, key: ValidKey): Promise<Access> => {
    const verdict = await deps.hitAccount(
        surface,
        key.accountId,
        accountLimit(key, deps.defaultLimit),
    );
    const identity: Identity = { kind: 'keyed', keyId: key.keyId, accountId: key.accountId };

    if (!verdict.allowed) {
        return {
            refusal: rateLimitedProblem(
                verdict,
                limitHeaders({ identity, verdict, tier: 'key' }),
                'account',
            ),
            identity,
            verdict,
            outcome: 'limited',
            tier: 'key',
            scope: 'account',
        };
    }

    const spent = (daily: RateVerdict, scope: 'account' | 'key'): Access => ({
        refusal: dailyQuotaProblem(
            daily,
            limitHeaders({ identity, verdict: daily, tier: 'key' }),
            scope,
        ),
        identity,
        verdict: daily,
        outcome: 'limited',
        tier: 'key',
        scope,
    });

    const capKey = keyDailyCounterKey(key.keyId);

    if (key.dailyLimit !== null) {
        const capped = await deps.hitDaily(capKey, key.dailyLimit);

        if (!capped.allowed) {
            return spent(capped, 'key');
        }
    }

    const daily = await deps.hitDaily(
        accountDailyCounterKey(key.accountId),
        key.accountDailyLimit ?? deps.defaultDailyLimit,
    );

    if (!daily.allowed) {
        if (key.dailyLimit !== null) {
            await deps.refundDaily(capKey);
        }

        return spent(daily, 'account');
    }

    return { identity, verdict, outcome: 'allowed', tier: 'key' };
};

/** `surface` unset means no limit and no key check. `daily` false skips the daily allowances. */
export const decideAccess = async (
    deps: AccessDeps,
    {
        surface,
        keys,
        headers,
        ip,
        daily,
    }: {
        surface: Surface | undefined;
        keys: boolean;
        headers: Headers;
        ip: string;
        daily: boolean;
    },
): Promise<Access> => {
    const anonymous: Identity = { kind: 'anonymous' };
    const limited = (verdict: RateVerdict, tier: LimitTier): Access =>
        verdict.allowed
            ? { identity: anonymous, verdict, tier }
            : {
                  refusal: rateLimitedProblem(
                      verdict,
                      limitHeaders({ identity: anonymous, verdict, tier }),
                  ),
                  identity: anonymous,
                  verdict,
                  tier,
                  scope: 'address',
              };

    // `cookieless` ignores any visitor token, for a key the store lacks or cannot check.
    const countAnonymous = async (cookieless = false): Promise<Access> => {
        if (!surface) {
            return { identity: anonymous };
        }

        if (!honorsKeys(surface)) {
            return limited(
                await deps.hitAddress(surface, ip, deps.anonymousLimits.address[surface]),
                'address',
            );
        }

        const limits = deps.anonymousLimits;
        const visitorsOn = deps.visitorLimits();
        const visitorId = visitorsOn && !cookieless ? deps.visitor(headers) : null;
        const tier: LimitTier = visitorId === null ? 'address' : 'visitor';
        const dayLimit = daily ? limits.daily : 0;
        const ceilingLimit = daily ? limits.dailyAddress : 0;
        const plan: AdmissionPlan = {
            minute:
                visitorId !== null
                    ? { key: visitorCounterKey(surface, visitorId), limit: limits.address[surface] }
                    : visitorsOn
                      ? {
                            key: cookielessCounterKey(surface, ip),
                            limit: limits.cookieless,
                        }
                      : { key: addressCounterKey(surface, ip), limit: limits.address[surface] },
        };

        if (visitorsOn) {
            plan.backstop = {
                key: backstopCounterKey(surface, ip),
                limit: limits.backstop,
            };
        }

        if (dayLimit > 0) {
            plan.day = {
                key:
                    visitorId === null
                        ? cookielessDailyCounterKey(surface, ip)
                        : visitorDailyCounterKey(surface, visitorId),
                limit: dayLimit,
            };
        }

        if (ceilingLimit > 0) {
            plan.ceiling = { key: addressDailyCounterKey(surface, ip), limit: ceilingLimit };
        }

        const { refusedBy, verdicts } = await deps.admit(plan);

        if (refusedBy === null) {
            return { identity: anonymous, verdict: verdicts.minute, tier };
        }

        const verdict = verdicts[refusedBy]!;
        const own = refusedBy === 'minute' || refusedBy === 'day';
        const scope = own && visitorId !== null ? 'visitor' : 'address';
        const refused: Access = { identity: anonymous, verdict, tier, scope };
        const rate = limitHeaders(refused);

        if (isDailyStage(refusedBy)) {
            const whose = !own
                ? 'address'
                : visitorId !== null
                  ? 'visitor'
                  : visitorsOn
                    ? 'cookieless'
                    : 'address';

            return {
                ...refused,
                refusal: anonymousDailyProblem(
                    verdict,
                    rate,
                    whose,
                    keys ? { dailyLimit: deps.defaultDailyLimit } : undefined,
                ),
            };
        }

        return {
            ...refused,
            refusal:
                visitorsOn && visitorId === null && keys
                    ? cookielessLimitedProblem(verdict, rate, {
                          limit: deps.defaultLimit,
                          dailyLimit: deps.defaultDailyLimit,
                      })
                    : rateLimitedProblem(verdict, rate, scope),
        };
    };

    if (!keys || !honorsKeys(surface)) {
        return countAnonymous();
    }

    const read = readApiKey(headers);

    if (read.kind === 'none') {
        return countAnonymous();
    }

    if (read.kind === 'conflict') {
        return { refusal: conflictingKeysProblem(), identity: anonymous };
    }

    if (read.kind === 'too-long') {
        return { refusal: invalidKeyProblem(), identity: anonymous, outcome: 'invalid' };
    }

    if (!deps.tagValid(read.key)) {
        return { refusal: invalidKeyProblem(), identity: anonymous, outcome: 'forged' };
    }

    const cached = await deps.verifier.cachedValid(read.key);

    if (cached) {
        return countAccount(deps, surface, cached);
    }

    const found = await deps.verifier.verify(read.key);

    if (found.kind === 'valid') {
        return countAccount(deps, surface, found);
    }

    const address = await countAnonymous(true);

    if (found.kind === 'unavailable' || address.refusal) {
        return { ...address, outcome: address.refusal ? 'limited' : 'unavailable' };
    }

    // The call spent the address's counts, so the 401 has them and the tier.
    return {
        ...address,
        refusal: invalidKeyProblem(limitHeaders(address)),
        outcome: 'invalid',
    };
};

/**
 * For a call whose upstream counts it (the `/v2` gateway), so nothing is counted here. The
 * credential is checked while `keys` is on, by the contract's `x-request-checks.credentials`. With
 * `ignoresCredential`, on a route that reads none, a bad one leaves the call anonymous.
 */
export const identifyCaller = async (
    deps: Pick<AccessDeps, 'verifier' | 'tagValid'>,
    {
        surface,
        keys,
        headers,
        ignoresCredential = false,
    }: {
        surface: Surface | undefined;
        keys: boolean;
        headers: Headers;
        ignoresCredential?: boolean;
    },
): Promise<Access> => {
    const anonymous: Identity = { kind: 'anonymous' };

    if (!keys || !honorsKeys(surface)) {
        return { identity: anonymous };
    }

    const refused = (refusal: Response, outcome?: KeyOutcome): Access => ({
        identity: anonymous,
        ...(outcome && { outcome }),
        ...(!ignoresCredential && { refusal }),
    });
    const read = readCredential(headers);

    switch (read.kind) {
        case 'none':
            return { identity: anonymous };
        case 'repeated':
            return refused(repeatedCredentialProblem(read.header));
        case 'conflict':
            return refused(conflictingKeysProblem());
        case 'token':
            return refused(foreignTokenProblem());
        case 'malformed':
        case 'too-long':
            return refused(invalidKeyProblem(), 'invalid');
    }

    if (!deps.tagValid(read.key)) {
        return refused(invalidKeyProblem(), 'forged');
    }

    const found =
        (await deps.verifier.cachedValid(read.key)) ?? (await deps.verifier.verify(read.key));

    if (found.kind === 'valid') {
        return {
            identity: { kind: 'keyed', keyId: found.keyId, accountId: found.accountId },
            outcome: 'allowed',
        };
    }

    // dfo-apis checks a key that could not be checked here.
    return found.kind === 'unavailable'
        ? { identity: anonymous, outcome: 'unavailable' }
        : refused(invalidKeyProblem(), 'invalid');
};
