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

/**
 * One corpus page in the Fumadocs page frame, as the page template draws it:
 * breadcrumb, title, description, then the page actions above a hairline;
 * the outline beside the body from 1280 px, and an "On this page" list above
 * the body below that; the body; then when the page last changed, and the
 * previous and next pages. A page that sets `template: essay` draws as an
 * essay (DocsEssay) instead. A pattern (`pattern`) adds the
 * eyebrow over the title and its building blocks under the page actions; the
 * patterns index lists `patterns` after its body, and a tab-index page lists
 * its tab's pages (`tabList`) there. A page whose template the site does not
 * know draws as a plain page.
 */

const UPDATED = new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
});

/** When the page last changed, from its `last_modified`; nothing when the
 *  corpus gives no date or one that does not parse. */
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
