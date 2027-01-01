import { visitorTokensConfigured } from '@/lib/tokens/sign';
import { visitorToken } from '@/lib/tokens/visitor';

import { accountFor } from './account';
import { accountCaller, countedCaller } from './caller';

import type { ForwardOptions } from './forward';

// The routes that name their caller to the harness, which names it to dfo-apis, so dfo-apis counts
// the turn's calls under that caller's allowance. A signed-in user's account digest goes with it,
// for the harness to log on the turn.
const IDENTIFIED_ROUTES = new Set(['turn', 'interrupt', 'resume']);

// The Studio proxy's ownership check reads the session first, through the same once-per-request
// read, and refuses the call when it does not answer, so a call that reaches this wait finds the
// read already settled.
const ACCOUNT_TIMEOUT_MS = 1_000;

// Built once, so an unset EXPORT_ID_HMAC_KEY logs its warning once per process.
const defaultAccountOf = accountFor(process.env);

type Identity = Pick<ForwardOptions, 'caller' | 'account' | 'studioVisitorToken' | 'studioAddress'>;

/**
 * `readUserId` runs only when forward() asks. A read that rejects or runs past `timeoutMs` sends
 * the call as the visitor, without an account.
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
                // A session read error can contain the cookie it read, so only its name.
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
