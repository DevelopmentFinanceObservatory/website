import { visitorTokensConfigured } from '@/lib/tokens/sign';
import { visitorToken } from '@/lib/tokens/visitor';

import { accountFor } from './account';
import { accountCaller, countedCaller } from './caller';

import type { ForwardOptions } from './forward';

// The Studio routes that name their caller to the harness: the caller the site
// identified in x-dfo-caller (src/lib/proxy/caller), the signed-in user's
// account as a `user:` key or else the visitor's `ip:` key (countedCaller, by
// the IPv6 block the `/v2` gateway names a caller by), which the harness
// names to dfo-apis as the caller a turn serves, so dfo-apis counts the
// turn's calls under that allowance; and, for a signed-in user, the account
// digest the event export also writes (src/lib/proxy/account), which the
// harness logs on the turn.
const IDENTIFIED_ROUTES = new Set(['turn', 'interrupt', 'resume']);

// How long forward() waits on the session read before it sends the call as
// the visitor, without an account. The Studio proxy's ownership check reads
// the session first, through the same once-per-request read, waits up to its
// own OWNERSHIP_TIMEOUT_MS and refuses the call with 503 when the read does
// not answer (src/lib/studio/studioAccess), so a call that reaches this wait
// finds the read already settled.
const ACCOUNT_TIMEOUT_MS = 1_000;

// Built once, so an unset EXPORT_ID_HMAC_KEY logs its warning once per process.
const defaultAccountOf = accountFor(process.env);

type Identity = Pick<ForwardOptions, 'caller' | 'account' | 'studioVisitorToken' | 'studioAddress'>;

/**
 * The caller and account options for a Studio `route`: both for an identified
 * route, neither for any other. `readUserId` reads the signed-in user's id,
 * once, and runs only when forward() asks for the caller or the account. A
 * read that rejects, or has not answered within `timeoutMs`, sends the call
 * as the visitor, without an account.
 */
export const studioIdentity = (
    route: string,
    incoming: Headers,
    readUserId: () => Promise<string | null>,
    {
        accountOf = defaultAccountOf,
        callerOf = accountCaller,
        timeoutMs = ACCOUNT_TIMEOUT_MS,
    }: {
        accountOf?: (userId: string | null) => string | undefined;
        callerOf?: (userId: string) => string | undefined;
        timeoutMs?: number;
    } = {},
): Identity => {
    if (!IDENTIFIED_ROUTES.has(route)) {
        return {};
    }

    let read: Promise<string | null> | undefined;
    const userId = (): Promise<string | null> => {
        read ??= (async () => {
            let timer: ReturnType<typeof setTimeout> | undefined;

            try {
                return await Promise.race([
                    readUserId(),
                    new Promise<never>((_, reject) => {
                        timer = setTimeout(
                            () => reject(new Error(`no answer within ${timeoutMs} ms`)),
                            timeoutMs,
                        );
                    }),
                ]);
            } catch (error) {
                // A session read error can carry the cookie it read, so only its name.
                console.error(
                    'studio: the session was not read for x-dfo-caller',
                    error instanceof Error ? error.name : 'unknown',
                );

                return null;
            } finally {
                clearTimeout(timer);
            }
        })();

        return read;
    };

    return {
        caller: async () => {
            const user = await userId();

            return (user === null ? undefined : callerOf(user)) ?? countedCaller(incoming);
        },
        account: async () => accountOf(await userId()),
        ...(visitorTokensConfigured() && {
            studioVisitorToken: async () => visitorToken(incoming, await userId()),
            studioAddress: () => countedCaller(incoming),
        }),
    };
};
