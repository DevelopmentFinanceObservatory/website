import { DocsPage, DocsTitle } from 'fumadocs-ui/layouts/docs/page';

import { DocsDraftMark, DocsEssayTags } from './DocsEssay';
import DocsLink from './DocsLink';
import DocsPageActions from './DocsPageActions';

import { ESSAYS_FEED_URL, essayDay, type Essay } from '@/lib/docs/source/essays';
import type { DocsSourcePage } from '@/lib/docs/source/source';
import { twinHref } from '@/lib/docs/source/twin';
import { SITE_ORIGIN } from '@/lib/site';

/**
 * The Technical blog's index, the corpus page that sets
 * `template: essay-index`: the page actions with a button for the RSS feed,
 * its title and description, then one row per essay, newest first, with the
 * date, title, description, author, reading time and tags, in one column.
 * Each title is a heading that holds the essay's link, whose hit area
 * covers the row.
 */
const DocsEssayIndex = ({ page, essays }: { page: DocsSourcePage; essays: Essay[] }) => {
    const markdownUrl = twinHref(page.slugs.join('/'));

    return (
        <DocsPage
            tableOfContent={{ enabled: false }}
            tableOfContentPopover={{ enabled: false }}
            breadcrumb={{ enabled: false }}
            footer={{ enabled: false }}
        >
            <DocsPageActions
                markdownUrl={markdownUrl}
                twinUrl={`${SITE_ORIGIN}${markdownUrl}`}
                title={page.data.title}
                feedUrl={ESSAYS_FEED_URL}
                lead={<DocsTitle>{page.data.title}</DocsTitle>}
            />
            {page.data.description && <p>{page.data.description}</p>}
            <ol className="docs-essay-list">
                {essays.map((essay) => (
                    <li key={essay.url}>
                        <time dateTime={essay.day}>{essayDay(essay)}</time>
                        <div className="docs-essay-entry">
                            <h2 className="docs-essay-entry-title">
                                <DocsLink href={essay.url}>{essay.title}</DocsLink>
                                {essay.draft && <DocsDraftMark />}
                            </h2>
                            {essay.description && (
                                <p className="docs-essay-entry-description">{essay.description}</p>
                            )}
                            <p className="docs-essay-entry-meta">
                                {essay.author} · {essay.minutes} min read
                                <DocsEssayTags tags={essay.tags} />
                            </p>
                        </div>
                    </li>
                ))}
            </ol>
        </DocsPage>
    );
};

export default DocsEssayIndex;
