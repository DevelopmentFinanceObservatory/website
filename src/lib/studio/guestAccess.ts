import 'server-only';

import { countedCaller } from '@/lib/proxy/caller';
import { guestSubject } from '@/lib/tokens/guest';
import { visitorTokensConfigured } from '@/lib/tokens/sign';

export const verifiedStudioGuest = (incoming: Headers): boolean =>
    Boolean(guestSubject(incoming) && countedCaller(incoming));

export function studioGuestChallenge(incoming: Headers): { siteKey: string | null } | undefined {
    if (!visitorTokensConfigured() || verifiedStudioGuest(incoming)) return undefined;

    return { siteKey: process.env.TURNSTILE_SITE_KEY?.trim() || null };
}
