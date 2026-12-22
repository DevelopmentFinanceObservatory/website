import type { Metadata } from 'next';
import { cookies } from 'next/headers';

import RouteMove from '@/components/atoms/RouteMove/RouteMove';
import Studio from '@/components/organisms/Studio/Studio';
import { getSession } from '@/lib/auth/session';
import { loadPageCopy, loadSiteCopy, siteCard } from '@/lib/cms/loader';
import { studioMetadata } from '@/lib/crawl';
import { pickExamples } from '@/lib/studio/examples';
import { pageVariant, promptEnabled, VARIANT_COOKIE } from '@/lib/studio/variant';

export const generateMetadata = (): Metadata =>
    studioMetadata(loadSiteCopy().studio, siteCard('studio'));

// Open to everyone; a guest gets a few free prompts and no history. The
// session read makes this a per-request render, so each visit draws its own
// examples.
const StudioPage = async () => {
    const session = await getSession();
    const variant = pageVariant(
        (await cookies()).get(VARIANT_COOKIE)?.value,
        promptEnabled(process.env.STUDIO_PROMPT_ENABLED),
    );

    const { prompts, ...copy } = (await loadPageCopy()).studio;

    return (
        <RouteMove layer="sheet">
            <Studio
                guest={!session}
                copy={copy}
                examples={pickExamples(prompts)}
                variant={variant}
            />
        </RouteMove>
    );
};

export default StudioPage;
