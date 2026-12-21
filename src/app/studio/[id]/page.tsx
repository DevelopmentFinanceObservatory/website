import type { Metadata } from 'next';
import { cookies } from 'next/headers';

import Studio from '@/components/organisms/Studio/Studio';
import { getSession } from '@/lib/auth/session';
import { loadPageCopy, loadSiteCopy, siteCard } from '@/lib/cms/loader';
import { studioMetadata } from '@/lib/crawl';
import { pickExamples } from '@/lib/studio/examples';
import { pageVariant, promptEnabled, VARIANT_COOKIE } from '@/lib/studio/variant';

export const generateMetadata = (): Metadata =>
    studioMetadata(loadSiteCopy().studio, siteCard('studio'));

// A conversation's own URL — the Studio opens straight on it (a refresh, a
// link, a fresh fork). A guest has nothing saved, so lands on the landing.
const StudioConversationPage = async ({ params }: { params: Promise<{ id: string }> }) => {
    const { id } = await params;
    const session = await getSession();
    const variant = pageVariant(
        (await cookies()).get(VARIANT_COOKIE)?.value,
        promptEnabled(process.env.STUDIO_PROMPT_ENABLED),
    );

    const { prompts, ...copy } = (await loadPageCopy()).studio;

    return (
        <Studio
            openId={id}
            guest={!session}
            copy={copy}
            examples={pickExamples(prompts)}
            variant={variant}
        />
    );
};

export default StudioConversationPage;
