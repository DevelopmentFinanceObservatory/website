import 'server-only';

import type { Metadata } from 'next';

import { CARD_SIZE, CARD_TYPE, DFO_ORGANIZATION, pageOpenGraph, SITE_ORIGIN } from '../site.ts';
import { docsCardOf } from './card.ts';
import { ESSAY_AUTHOR, ESSAYS_FEED_URL, ESSAYS_URL, essayOf } from './source/essays.ts';
import type { DocsCorpus, DocsSourcePage } from './source/source.ts';

/**
 * What a docs page tells link previews and search engines: its metadata
 * (title, description, Open Graph, alternates) and its schema.org JSON-LD.
 * Link previews name the card and the page on the request origin, so a dev
 * link previews from dev; the canonical link and the JSON-LD name
 * SITE_ORIGIN, the site search engines index.
 */

/** The home page's title in the corpus is "Home", which names nothing in a
 *  preview; its card says the same. */
const HOME_TITLE = 'Documentation';

const titleOf = (page: DocsSourcePage): string =>
    page.url === '/docs' ? HOME_TITLE : page.data.title;

/** The page's card (src/app/docs-card) on `origin`. The corpus version in
 *  the query gives each version's card its own URL, so caches refresh. */
export const docsCardUrl = (corpus: DocsCorpus, page: DocsSourcePage, origin: string): string =>
    `${origin}/docs-card${page.url.slice('/docs'.length)}?v=${encodeURIComponent(corpus.version)}`;

/** The card's words as its alt text, or the page's title. */
const cardAlt = (corpus: DocsCorpus, page: DocsSourcePage): string => {
    const card = docsCardOf(corpus, page.slugs);

    if (!card) {
        return titleOf(page);
    }

    return `${card.kicker}: ${card.title}${card.line ? `. ${card.line}` : ''}`;
};

/**
 * The metadata of the docs page `page`, the reader having asked on
 * `origin`. Next replaces each top-level key whole, so this builds the one
 * `alternates` object, with the canonical link beside the Markdown twin and,
 * on the blog index, the feed.
 */
export const docsPageMetadata = (
    corpus: DocsCorpus,
    page: DocsSourcePage,
    origin: string,
): Metadata => {
    const essay = essayOf(page);
    const description = page.data.description;

    return {
        title: corpus.titleOf(page),
        description,
        alternates: {
            canonical: `${SITE_ORIGIN}${page.url}`,
            types: {
                'text/markdown': `${page.url}.md`,
                ...(page.data.frontmatter.template === 'essay-index' && {
                    'application/rss+xml': ESSAYS_FEED_URL,
                }),
            },
        },
        openGraph: pageOpenGraph({
            title: titleOf(page),
            description,
            url: `${origin}${page.url}`,
            image: {
                url: docsCardUrl(corpus, page, origin),
                ...CARD_SIZE,
                type: CARD_TYPE,
                alt: cardAlt(corpus, page),
            },
            ...(essay && { publishedTime: essay.day, authors: [essay.author] }),
        }),
        // Slack shows these two pairs under an essay's title.
        ...(essay && {
            other: {
                'twitter:label1': 'Written by',
                'twitter:data1': essay.author,
                'twitter:label2': 'Reading time',
                'twitter:data2': `${essay.minutes} min read`,
            },
        }),
    };
};

/**
 * The schema.org description of `page` as one JSON-LD object: a
 * `BlogPosting` for an essay, a `Blog` for the blog index and a
 * `TechArticle` for any other page, with a `BreadcrumbList` of the trail's
 * linked crumbs and the page itself. The byline ESSAY_AUTHOR names the
 * Observatory, which is the author; any other byline names a person.
 */
export const docsStructuredData = (corpus: DocsCorpus, page: DocsSourcePage): object => {
    const url = `${SITE_ORIGIN}${page.url}`;
    const title = titleOf(page);
    const description = page.data.description;
    const described = description !== undefined && { description };
    const essay = essayOf(page);

    const main = essay
        ? {
              '@type': 'BlogPosting',
              headline: title,
              ...described,
              datePublished: essay.day,
              author:
                  essay.author === ESSAY_AUTHOR
                      ? DFO_ORGANIZATION
                      : { '@type': 'Person', name: essay.author },
              publisher: DFO_ORGANIZATION,
              image: docsCardUrl(corpus, page, SITE_ORIGIN),
              url,
              mainEntityOfPage: url,
              isPartOf: { '@type': 'Blog', url: `${SITE_ORIGIN}${ESSAYS_URL}` },
          }
        : page.data.frontmatter.template === 'essay-index'
          ? { '@type': 'Blog', name: title, ...described, url, publisher: DFO_ORGANIZATION }
          : {
                '@type': 'TechArticle',
                headline: title,
                ...described,
                image: docsCardUrl(corpus, page, SITE_ORIGIN),
                url,
                publisher: DFO_ORGANIZATION,
            };

    // A crumb without an href is a folder with no page of its own; Google
    // asks for a URL on every item but the last.
    const crumbs = corpus
        .trailOf(page)
        .flatMap(({ title: name, href }) =>
            href === undefined ? [] : [{ name, item: `${SITE_ORIGIN}${href}` }],
        );
    const breadcrumb = crumbs.length > 0 && {
        '@type': 'BreadcrumbList',
        itemListElement: [...crumbs, { name: title, item: url }].map((crumb, index) => ({
            '@type': 'ListItem',
            position: index + 1,
            ...crumb,
        })),
    };

    return {
        '@context': 'https://schema.org',
        '@graph': breadcrumb ? [main, breadcrumb] : [main],
    };
};
