import { DocsPage, DocsTitle } from 'fumadocs-ui/layouts/docs/page';

import { DocsDraftMark, DocsEssayTags } from './DocsEssay';
import DocsLink from './DocsLink';

import { ESSAYS_FEED_URL, essayDay, type Essay } from '@/lib/docs/source/essays';
import type { DocsSourcePage } from '@/lib/docs/source/source';

/**
 * The Technical blog's index, the corpus page that sets
 * `template: essay-index`: its title and description, links to the RSS feed
 * and llms.txt, then one row per essay, newest first, with the date, title,
 * description, author, reading time and tags. Each title is a heading that
 * holds the essay's link, whose hit area covers the row.
 */
const DocsEssayIndex = ({ page, essays }: { page: DocsSourcePage; essays: Essay[] }) => (
    <DocsPage
        tableOfContent={{ enabled: false }}
        tableOfContentPopover={{ enabled: false }}
        breadcrumb={{ enabled: false }}
        footer={{ enabled: false }}
        className="docs-essay"
    >
        <p className="docs-eyebrow">DFO docs</p>
        <DocsTitle className="docs-essay-title">{page.data.title}</DocsTitle>
        {page.data.description && <p className="docs-essay-lede">{page.data.description}</p>}
        <p className="docs-essay-feeds">
            <a href={ESSAYS_FEED_URL}>RSS feed</a>
            <span aria-hidden="true">·</span>
            <a href="/llms.txt">llms.txt</a>
        </p>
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

export default DocsEssayIndex;
