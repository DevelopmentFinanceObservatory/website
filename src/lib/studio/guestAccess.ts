import 'server-only';

import { componentPagesEnabled } from '@/lib/components/paths';
import { countedCaller } from '@/lib/proxy/caller';
import { guestSubject } from '@/lib/tokens/guest';
import { visitorTokensEnabled } from '@/lib/tokens/sign';

export const guestStudioEnabled = (): boolean => componentPagesEnabled() && visitorTokensEnabled();

export const verifiedStudioGuest = (incoming: Headers): boolean =>
    Boolean(guestSubject(incoming) && countedCaller(incoming));

export function studioGuestChallenge(incoming: Headers): { siteKey: string | null } | undefined {
    if (!guestStudioEnabled() || verifiedStudioGuest(incoming)) return undefined;

    return { siteKey: process.env.TURNSTILE_SITE_KEY?.trim() || null };
}
