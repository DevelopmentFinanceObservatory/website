import { DocsBody, DocsPage, DocsTitle } from 'fumadocs-ui/layouts/docs/page';

import { DocsChangelogVersions } from './DocsChangelogEntry';
import DocsLink from './DocsLink';
import { renderShellPage } from './DocsShellPage';

import {
    CHANGELOG_FEED_URL,
    ENTRY_HEADINGS,
    changelogDay,
    type ChangelogEntry,
} from '@/lib/docs/source/changelog';
import type { DocsSourcePage } from '@/lib/docs/source/source';

/**
 * The changelog's index, the corpus page that sets `template: changelog`:
 * its title and description, links to the RSS feed and llms.txt, the page's
 * own body, then one row per entry, newest first: the date in its own column,
 * the title linking to the entry's page, the version labels, and the entry's
 * body with its headings one level down.
 */
const DocsChangelog = async ({
    page,
    entries,
}: {
    page: DocsSourcePage;
    entries: ChangelogEntry[];
}) => {
    const intro = page.data.content.trim() ? (await renderShellPage(page)).body : undefined;
    const bodies = await Promise.all(
        entries.map(async (entry) => (await renderShellPage(entry.page, ENTRY_HEADINGS)).body),
    );

    return (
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
                <a href={CHANGELOG_FEED_URL}>RSS feed</a>
                <span aria-hidden="true">·</span>
                <a href="/llms.txt">llms.txt</a>
            </p>
            {intro && <DocsBody>{intro}</DocsBody>}
            <ol className="docs-changelog-list">
                {entries.map((entry, index) => (
                    <li key={entry.url}>
                        <time dateTime={entry.day}>{changelogDay(entry)}</time>
                        <div className="docs-changelog-entry">
                            <h2 className="docs-changelog-entry-title">
                                <DocsLink href={entry.url}>{entry.title}</DocsLink>
                            </h2>
                            {entry.versions.length > 0 && (
                                <p className="docs-changelog-versions">
                                    <DocsChangelogVersions versions={entry.versions} />
                                </p>
                            )}
                            <DocsBody className="docs-changelog-body">{bodies[index]}</DocsBody>
                        </div>
                    </li>
                ))}
            </ol>
        </DocsPage>
    );
};

export default DocsChangelog;
