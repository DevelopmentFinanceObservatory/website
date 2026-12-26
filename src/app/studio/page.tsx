import type { Metadata } from 'next';
import { cookies, headers } from 'next/headers';

import RouteMove from '@/components/atoms/RouteMove/RouteMove';
import Studio from '@/components/organisms/Studio/Studio';
import { getSession } from '@/lib/auth/session';
import { pickExamples } from '@/lib/studio/examples';
import { studioGuestChallenge } from '@/lib/studio/guestAccess';
import { guestPromptAllowance } from '@/lib/studio/promptAllowance';
import { pageVariant, promptEnabled, VARIANT_COOKIE } from '@/lib/studio/variant';

export const metadata: Metadata = {
    title: 'DFO Studio',
    robots: { index: false, follow: false },
};

// Open to everyone; a guest gets a few free prompts and no history. The
// session read makes this a per-request render, so each visit draws its own
// examples.
const StudioPage = async () => {
    const session = await getSession();
    const guestVerification = session ? undefined : studioGuestChallenge(await headers());
    const variant = pageVariant(
        (await cookies()).get(VARIANT_COOKIE)?.value,
        promptEnabled(process.env.STUDIO_PROMPT_ENABLED),
    );

    return (
        <RouteMove layer="sheet">
            <Studio
                guest={!session}
                guestPrompts={guestPromptAllowance()}
                guestVerification={guestVerification}
                examples={pickExamples()}
                variant={variant}
            />
        </RouteMove>
    );
};

export default StudioPage;
