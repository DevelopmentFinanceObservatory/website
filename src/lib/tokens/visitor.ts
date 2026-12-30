import 'server-only';

import { countedCaller } from '@/lib/proxy/caller';

import { guestSubject } from './guest';
import { mintToken, visitorTokensConfigured } from './sign';
import { userSubject } from './subject';

export const visitorToken = (headers: Headers, userId: string | null): string | undefined => {
    if (!visitorTokensConfigured()) return undefined;
    if (userId) return mintToken({ tier: 'user', sub: userSubject(userId) });

    const sub = guestSubject(headers);
    const adr = sub ? countedCaller(headers) : undefined;

    return sub && adr ? mintToken({ tier: 'guest', sub, adr }) : undefined;
};
