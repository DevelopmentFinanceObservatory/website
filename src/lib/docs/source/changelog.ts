import { createElement, type ComponentProps } from 'react';

import { SITE_ORIGIN } from '../../site.ts';
import { element, essayDay, essaysFeedServed, escapeXml } from './essays.ts';
import type { DocsCorpus, DocsSourcePage } from './source.ts';

/**
 * The changelog: corpus pages whose front matter sets
 * `template: changelog-entry` (dfo-docs docs/contracts/docs-corpus.md,
 * "Changelog"). The index page, `changelog/index.md`, sets
 * `template: changelog` and lists them with their bodies; the feed at
 * /docs/changelog/rss.xml carries every entry.
 */

/** Where the index and the feed live. */
export const CHANGELOG_URL = '/docs/changelog';
export const CHANGELOG_FEED_URL = `${CHANGELOG_URL}/rss.xml`;

/** Whether the feed is served: wherever the essays feed is. */
export const changelogFeedServed = essaysFeedServed;

export type ChangelogVersion = { name: string; version: string };

/** The shape of a changelog entry: an id, title and date, with optional
 *  versions and URL, and the page and day beside them. */
export type ChangelogEntry = {
    id: string;
    title: string;
    date: Date;
    versions: ChangelogVersion[];
    url: string;
    page: DocsSourcePage;
    description: string | undefined;
    /** The front matter `date`, as written (`YYYY-MM-DD`). */
    day: string;
};

/**
 * A heading of an entry's body on the index, one level below its Markdown
 * level and never above `h3`, because the entry title is the `h2`; none goes
 * past `h6`. It carries no `id`, so two entries that both have a "Fixed"
 * section leave no repeated id on the page. The entry's own page keeps the ids.
 */
const entryHeading = (level: number) => {
    const tag = `h${Math.min(Math.max(level, 2) + 1, 6)}`;
    const Heading = ({ children }: ComponentProps<'h2'>) => createElement(tag, null, children);

    return Heading;
};

export const ENTRY_HEADINGS = {
    h1: entryHeading(1),
    h2: entryHeading(2),
    h3: entryHeading(3),
    h4: entryHeading(4),
    h5: entryHeading(5),
    h6: entryHeading(6),
};

/** The changelog's index page, `changelog/index.md`, or undefined when the
 *  corpus has none. */
export const changelogIndexOf = ({ source }: DocsCorpus): DocsSourcePage | undefined =>
    source.getPage(CHANGELOG_URL.split('/').slice(2));

/** The page as a changelog entry, or undefined when it is none. */
export const changelogEntryOf = (page: DocsSourcePage): ChangelogEntry | undefined => {
    const { frontmatter } = page.data;

    if (frontmatter.template !== 'changelog-entry') {
        return undefined;
    }

    // The corpus schema (source.ts) refuses an entry without a date.
    if (frontmatter.date === undefined) {
        throw new Error(`the changelog entry ${page.url} has no date`);
    }

    return {
        id: frontmatter.id,
        title: page.data.title,
        date: new Date(`${frontmatter.date}T00:00:00Z`),
        versions: frontmatter.versions ?? [],
        url: page.url,
        page,
        description: page.data.description,
        day: frontmatter.date,
    };
};

/** Every changelog entry in the corpus, newest first, then by title. */
export const changelogEntries = ({ source }: DocsCorpus): ChangelogEntry[] =>
    source
        .getPages()
        .flatMap((page) => changelogEntryOf(page) ?? [])
        .sort((a, b) => b.day.localeCompare(a.day) || a.title.localeCompare(b.title));

/** An entry's date as the pages show it: `27 Nov 2026`. */
export const changelogDay = essayDay;

/** A version as its label reads: `development-finance (Python) 0.9.0`. */
export const versionLabel = ({ name, version }: ChangelogVersion): string => `${name} ${version}`;

/** The line under an entry's title in its twin: the day, then its versions. */
export const changelogTwinLine = (entry: ChangelogEntry): string =>
    [entry.day, ...entry.versions.map(versionLabel)].join(' · ');

/** The index twin's list: one line per entry, newest first, linking its twin. */
export const changelogTwinList = (corpus: DocsCorpus, origin: string = SITE_ORIGIN): string =>
    changelogEntries(corpus)
        .map((entry) => {
            const description = entry.description ? `: ${entry.description}` : '';

            return `- [${entry.title}](${origin}${entry.url}.md) (${changelogTwinLine(entry)})${description}`;
        })
        .join('\n');

/** Every entry as an RSS 2.0 feed, newest first. Each version is a `category`. */
export const changelogFeed = (corpus: DocsCorpus, origin: string = SITE_ORIGIN): string => {
    const list = changelogEntries(corpus);
    const index = changelogIndexOf(corpus);
    const items = list.map((entry) =>
        [
            '    <item>',
            `      ${element('title', entry.title)}`,
            `      ${element('link', `${origin}${entry.url}`)}`,
            `      <guid isPermaLink="true">${escapeXml(`${origin}${entry.url}`)}</guid>`,
            `      ${element('pubDate', entry.date.toUTCString())}`,
            ...entry.versions.map(
                (version) => `      ${element('category', versionLabel(version))}`,
            ),
            ...(entry.description ? [`      ${element('description', entry.description)}`] : []),
            '    </item>',
        ].join('\n'),
    );

    return [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">',
        '  <channel>',
        `    ${element('title', 'DFO changelog')}`,
        `    ${element('link', `${origin}${CHANGELOG_URL}`)}`,
        `    <atom:link href="${escapeXml(`${origin}${CHANGELOG_FEED_URL}`)}" rel="self" type="application/rss+xml"/>`,
        `    ${element('description', index?.data.description ?? 'What changed in the Development Finance Observatory.')}`,
        '    <language>en-gb</language>',
        ...(list[0] ? [`    ${element('lastBuildDate', list[0].date.toUTCString())}`] : []),
        ...items,
        '  </channel>',
        '</rss>',
        '',
    ].join('\n');
};
