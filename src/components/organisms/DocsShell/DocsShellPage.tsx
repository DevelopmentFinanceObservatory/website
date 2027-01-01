import { InlineTOC } from 'fumadocs-ui/components/inline-toc';
import { DocsBody, DocsDescription, DocsPage, DocsTitle } from 'fumadocs-ui/layouts/docs/page';

import DocsEssay from './DocsEssay';
import DocsPageActions from './DocsPageActions';
import DocsPageFooter from './DocsPageFooter';
import { DocsPatternBlocks, DocsPatternEyebrow, DocsPatternList } from './DocsPattern';
import DocsTabList from './DocsTabList';
import { renderPageBody } from './pageBody';

import type { TabListGroup } from '@/lib/docs/layout/tabs';
import { essayOf } from '@/lib/docs/source/essays';
import type { Pattern } from '@/lib/docs/source/patterns';
import type { DocsSourcePage } from '@/lib/docs/source/source';
import { twinHref } from '@/lib/docs/source/twin';
import { SITE_ORIGIN } from '@/lib/site';

const UPDATED = new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
});

const LastUpdated = ({ value }: { value: string | undefined }) => {
    const date = value ? new Date(value) : undefined;

    if (!date || Number.isNaN(date.getTime())) {
        return null;
    }

    return (
        <p className="docs-updated">
            Last updated <time dateTime={date.toISOString()}>{UPDATED.format(date)}</time>
        </p>
    );
};

const DocsShellPage = async ({
    page,
    pattern,
    patterns,
    tabList,
}: {
    page: DocsSourcePage;
    pattern?: Pattern;
    patterns?: Pattern[];
    tabList?: TabListGroup[];
}) => {
    const { title, description, frontmatter } = page.data;
    const external = frontmatter.kind === 'external' ? frontmatter.external_url : undefined;
    const rendered = external ? undefined : await renderPageBody(page);
    const toc = rendered?.toc ?? [];
    const markdownUrl = twinHref(page.slugs.join('/'));
    const essay = essayOf(page);

    if (essay) {
        return (
            <DocsEssay
                essay={essay}
                body={rendered?.body}
                markdownUrl={markdownUrl}
                twinUrl={`${SITE_ORIGIN}${markdownUrl}`}
            />
        );
    }

    return (
        <DocsPage
            toc={toc}
            tableOfContentPopover={{ enabled: false }}
            breadcrumb={{ className: 'max-md:hidden' }}
            slots={{ footer: DocsPageFooter }}
        >
            {pattern && <DocsPatternEyebrow pattern={pattern} />}
            <DocsPageActions
                markdownUrl={markdownUrl}
                twinUrl={`${SITE_ORIGIN}${markdownUrl}`}
                title={title}
                lead={<DocsTitle>{title}</DocsTitle>}
            />
            <DocsDescription>{description}</DocsDescription>
            {pattern && <DocsPatternBlocks blocks={pattern.blocks} />}
            {toc.length > 1 && (
                <InlineTOC items={toc} className="docs-inline-toc xl:hidden">
                    On this page
                </InlineTOC>
            )}
            <DocsBody>
                {external ? (
                    <p>
                        {title} publishes its own documentation:{' '}
                        <a href={external} target="_blank" rel="noreferrer">
                            open the {title} docs
                        </a>
                        .
                    </p>
                ) : (
                    rendered?.body
                )}
                {patterns && <DocsPatternList patterns={patterns} />}
                {tabList && <DocsTabList groups={tabList} />}
            </DocsBody>
            <LastUpdated value={frontmatter.last_modified} />
        </DocsPage>
    );
};

export default DocsShellPage;
