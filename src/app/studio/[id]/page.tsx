import type { Metadata } from 'next';
import { cookies, headers } from 'next/headers';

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

// A conversation's own URL — the Studio opens straight on it (a refresh, a
// link, a fresh fork). A guest has nothing saved, so lands on the landing.
const StudioConversationPage = async ({ params }: { params: Promise<{ id: string }> }) => {
    const { id } = await params;
    const session = await getSession();
    const guestVerification = session ? undefined : studioGuestChallenge(await headers());
    const variant = pageVariant(
        (await cookies()).get(VARIANT_COOKIE)?.value,
        promptEnabled(process.env.STUDIO_PROMPT_ENABLED),
    );

    return (
        <Studio
            openId={id}
            guest={!session}
            guestPrompts={guestPromptAllowance()}
            guestVerification={guestVerification}
            examples={pickExamples()}
            variant={variant}
        />
    );
};

export default StudioConversationPage;
