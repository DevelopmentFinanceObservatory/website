import type { Metadata } from 'next';

import CmsText from '@/components/atoms/CmsText/CmsText';
import Policy from '@/components/organisms/Policy/Policy';
import type { PolicyBlock } from '@/lib/cms/content';
import { loadPageCopy, loadSiteCopy, siteCard } from '@/lib/cms/loader';
import { pageOpenGraph, SITE_NAME } from '@/lib/site';

// Next replaces a segment's `openGraph` whole, so pageOpenGraph restates the
// site's name and card beside the page's description, as on the home page.
export const generateMetadata = (): Metadata => {
    const { title, description } = loadSiteCopy().aiPolicy.seo;

    return {
        title,
        description,
        openGraph: {
            ...pageOpenGraph({ title: SITE_NAME, description, image: siteCard('ai-policy') }),
            type: 'website',
        },
    };
};

const DAY = new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
});

/** The policy's blocks, each run of bulleted items as one list. */
const PolicyBody = ({ blocks }: { blocks: PolicyBlock[] }) =>
    blocks
        .reduce<(PolicyBlock | PolicyBlock[])[]>((groups, block) => {
            const last = groups.at(-1);

            if (block.kind === 'bullet' && Array.isArray(last)) {
                last.push(block);
            } else {
                groups.push(block.kind === 'bullet' ? [block] : block);
            }

            return groups;
        }, [])
        .map((group, index) =>
            Array.isArray(group) ? (
                <ul key={index}>
                    {group.map((item, at) => (
                        <li key={at}>
                            <CmsText spans={item.spans} />
                        </li>
                    ))}
                </ul>
            ) : group.kind === 'heading' ? (
                <h2 key={index}>
                    <CmsText spans={group.spans} />
                </h2>
            ) : (
                <p key={index}>
                    <CmsText spans={group.spans} />
                </p>
            ),
        );

const AiPolicyPage = async () => {
    const { title, updated, body } = (await loadPageCopy()).aiPolicy;

    return (
        <main>
            <Policy
                title={title}
                lead={`Last updated ${DAY.format(new Date(`${updated}T00:00:00Z`))}`}
            >
                <PolicyBody blocks={body} />
            </Policy>
        </main>
    );
};

export default AiPolicyPage;
