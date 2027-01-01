import { SITE_ORIGIN } from '../../site.ts';
import type { DocsCorpus, DocsSourcePage } from './source.ts';

/**
 * The Technical blog: corpus pages whose front matter sets `template: essay`. The index page lists
 * drafts, and the feed leaves them out.
 */

export const ESSAY_AUTHOR = 'The DFO team';

export const ESSAYS_PATH = 'tech-blog';

export const ESSAYS_URL = `/docs/${ESSAYS_PATH}`;
export const ESSAYS_FEED_URL = `${ESSAYS_URL}/rss.xml`;

/**
 * Until the blog has a finished essay, the site leaves the ESSAYS_PATH folder out of the corpus it
 * opens.
 */
export const essaysPublished = (
    frontmatters: Iterable<{ template?: unknown; status?: unknown }>,
): boolean => {
    for (const { template, status } of frontmatters) {
        if (template === 'essay' && status !== 'draft') {
            return true;
        }
    }

    return false;
};

const WORDS_PER_MINUTE = 220;

export type Essay = {
    page: DocsSourcePage;
    title: string;
    description: string | undefined;
    url: string;
    day: string;
    date: Date;
    author: string;
    minutes: number;
    tags: string[];
    draft: boolean;
};

export const readingMinutes = (markdown: string): number =>
    Math.max(1, Math.ceil(markdown.split(/\s+/).filter(Boolean).length / WORDS_PER_MINUTE));

export const essayOf = (page: DocsSourcePage): Essay | undefined => {
    const { frontmatter } = page.data;

    if (frontmatter.template !== 'essay') {
        return undefined;
    }

    // The corpus schema refuses an essay without a date, so this only narrows the type.
    if (frontmatter.date === undefined) {
        throw new Error(`the essay ${page.url} has no date`);
    }

    return {
        page,
        title: page.data.title,
        description: page.data.description,
        url: page.url,
        day: frontmatter.date,
        date: new Date(`${frontmatter.date}T00:00:00Z`),
        author: frontmatter.author ?? ESSAY_AUTHOR,
        minutes: readingMinutes(page.data.content),
        tags: [...new Set(frontmatter.tags)],
        draft: frontmatter.status === 'draft',
    };
};

export const essays = ({ source }: DocsCorpus): Essay[] =>
    source
        .getPages()
        .flatMap((page) => essayOf(page) ?? [])
        .sort((a, b) => b.day.localeCompare(a.day) || a.title.localeCompare(b.title));

export const latestEssay = (corpus: DocsCorpus): Essay | undefined =>
    essays(corpus).find((essay) => !essay.draft);

const DAY = new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
});

export const essayDay = (essay: Pick<Essay, 'date'>): string => DAY.format(essay.date);

const escapeXml = (text: string): string =>
    text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

const element = (name: string, text: string): string => `<${name}>${escapeXml(text)}</${name}>`;

/**
 * A draft stays out: a reader marks an item seen by its guid, so a draft announced once would never
 * reach them finished. The byline goes in `dc:creator`, since RSS's `author` takes an email
 * address.
 */
export const essaysFeed = (
    corpus: DocsCorpus,
    origin: string = SITE_ORIGIN,
): string | undefined => {
    const index = corpus.source.getPage(ESSAYS_URL.split('/').slice(2));

    if (!index) {
        return undefined;
    }

    const list = essays(corpus).filter((essay) => !essay.draft);
    const items = list.map((essay) =>
        [
            '    <item>',
            `      ${element('title', essay.title)}`,
            `      ${element('link', `${origin}${essay.url}`)}`,
            `      <guid isPermaLink="true">${escapeXml(`${origin}${essay.url}`)}</guid>`,
            `      ${element('pubDate', essay.date.toUTCString())}`,
            `      ${element('dc:creator', essay.author)}`,
            ...essay.tags.map((tag) => `      ${element('category', tag)}`),
            ...(essay.description ? [`      ${element('description', essay.description)}`] : []),
            '    </item>',
        ].join('\n'),
    );

    return [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom" xmlns:dc="http://purl.org/dc/elements/1.1/">',
        '  <channel>',
        `    ${element('title', 'DFO technical blog')}`,
        `    ${element('link', `${origin}${ESSAYS_URL}`)}`,
        `    <atom:link href="${escapeXml(`${origin}${ESSAYS_FEED_URL}`)}" rel="self" type="application/rss+xml"/>`,
        `    ${element('description', index.data.description ?? 'How the Development Finance Observatory is built and why.')}`,
        '    <language>en-gb</language>',
        ...(list[0] ? [`    ${element('lastBuildDate', list[0].date.toUTCString())}`] : []),
        ...items,
        '  </channel>',
        '</rss>',
        '',
    ].join('\n');
};
