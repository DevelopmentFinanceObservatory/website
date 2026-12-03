import { initAdvancedSearch, type AdvancedIndex } from 'fumadocs-core/search/server';

import type { DocsCorpus, DocsSourcePage } from '../source/source.ts';

import { excerptOf, passageText } from './text.ts';

/**
 * Docs search over one corpus: Fumadocs' search server (an in-memory
 * zbsearch index of page titles, headings and passages) built from every
 * page's structured data, with each passage cleaned to prose (passageText).
 * One index is built per corpus object and kept while that object lives, so
 * a corpus that docsCorpus() swaps for a new version gets a new index on its
 * first search, and the old one goes with the old corpus.
 */

/** One page that matches a query. */
export type DocsSearchResult = {
    title: string;
    /** The page's URL, with the matched heading's anchor when there is one. */
    url: string;
    /** The page's Markdown twin, `<url>.md`; an external package's page has one too. */
    twin: string;
    /** The top-level docs section that lists the page, or null for a page at the top. */
    section: string | null;
    /** The heading of the matched passage, or null for a passage above the first heading. */
    heading: string | null;
    excerpt: string;
};

type PageEntry = {
    page: DocsSourcePage;
    section: string | null;
    /** Heading text by heading id. */
    headings: Map<string, string>;
    /** The first passage under each heading id (`''` above the first heading). */
    firstPassage: Map<string, string>;
    description: string;
};

type CorpusIndex = {
    search: ReturnType<typeof initAdvancedSearch>['search'];
    pages: Map<string, PageEntry>;
};

/**
 * Fumadocs' `limit` counts records, a page and its passages alike, so it is
 * set from the number of pages wanted. Each page brings its page record and
 * at most HITS_PER_PAGE of its best hits, one of which may be the page itself
 * (its title). Two hits always include the best heading or passage, the only
 * one searchDocs reads.
 */
const HITS_PER_PAGE = 2;
const RECORDS_PER_PAGE = HITS_PER_PAGE + 1;

const indexes = new WeakMap<DocsCorpus, Promise<CorpusIndex>>();

const pageIndex = async (
    corpus: DocsCorpus,
    page: DocsSourcePage,
): Promise<{ index: AdvancedIndex; entry: PageEntry }> => {
    const data = await page.data.structuredData();
    const contents = data.contents
        .map(({ heading, content, table }) => ({
            heading,
            content: passageText(content, { table: table !== undefined }),
        }))
        .filter(({ content }) => content);
    const headings = data.headings.map(({ id, content }) => ({
        id,
        content: passageText(content),
    }));
    const firstPassage = new Map<string, string>();

    for (const { heading = '', content } of contents) {
        if (!firstPassage.has(heading)) {
            firstPassage.set(heading, content);
        }
    }

    const trail = corpus.trailOf(page);
    const description = page.data.description ?? '';

    return {
        index: {
            id: page.url,
            title: page.data.title,
            description: description || undefined,
            url: page.url,
            breadcrumbs: trail.slice(1).map((crumb) => crumb.title),
            structuredData: { headings, contents },
        },
        entry: {
            page,
            section: trail[1]?.title ?? null,
            headings: new Map(headings.map(({ id, content }) => [id, content])),
            firstPassage,
            description,
        },
    };
};

const buildIndex = async (corpus: DocsCorpus): Promise<CorpusIndex> => {
    const built = await Promise.all(
        corpus.source.getPages().map((page) => pageIndex(corpus, page)),
    );
    const server = initAdvancedSearch({
        indexes: built.map(({ index }) => index),
        search: { groupBy: { properties: ['page_id'], maxResult: HITS_PER_PAGE } },
    });

    // The first search awaits the database Fumadocs builds; build it here so
    // a broken corpus fails the index and the next search tries again.
    await server.search('', { limit: 1 });

    return {
        search: server.search,
        pages: new Map(built.map(({ entry }) => [entry.page.url, entry])),
    };
};

/** The search index of `corpus`, built on first use and kept with the corpus object. */
export const docsSearchIndex = (corpus: DocsCorpus): Promise<CorpusIndex> => {
    let index = indexes.get(corpus);

    if (!index) {
        index = buildIndex(corpus);
        indexes.set(corpus, index);
        index.catch(() => {
            if (indexes.get(corpus) === index) {
                indexes.delete(corpus);
            }
        });
    }

    return index;
};

/** The anchor of a record URL (`/docs/a#b` → `b`), `''` for none. */
const anchorOf = (url: string): string => {
    const at = url.indexOf('#');

    return at === -1 ? '' : url.slice(at + 1);
};

/**
 * The pages of `corpus` that match `query`, best first, at most `limit`.
 * Each result describes its page's best record: a matched passage gives the
 * excerpt and its heading; a matched heading gives the heading and the first
 * passage under it; a matched title gives the description or the first
 * passage.
 */
export const searchDocs = async (
    corpus: DocsCorpus,
    query: string,
    limit: number,
): Promise<DocsSearchResult[]> => {
    const { search, pages } = await docsSearchIndex(corpus);
    const records = await search(query, { limit: limit * RECORDS_PER_PAGE });
    const results: DocsSearchResult[] = [];
    let current: { entry: PageEntry; best?: (typeof records)[number] } | undefined;

    const flush = () => {
        if (!current) {
            return;
        }

        const { entry, best } = current;
        const anchor = best ? anchorOf(best.url) : '';
        const text =
            best?.type === 'text'
                ? best.content
                : (entry.firstPassage.get(anchor) ??
                  (entry.description || entry.firstPassage.values().next().value || ''));
        const { page } = entry;

        results.push({
            title: page.data.title,
            url: anchor ? `${page.url}#${anchor}` : page.url,
            twin: `${page.url}.md`,
            section: entry.section,
            heading: entry.headings.get(anchor) ?? null,
            excerpt: excerptOf(text, query),
        });
        current = undefined;
    };

    for (const record of records) {
        if (record.type === 'page') {
            flush();

            if (results.length >= limit) {
                break;
            }

            const entry = pages.get(record.url);

            current = entry ? { entry } : undefined;
        } else if (current && !current.best) {
            current.best = record;
        }
    }

    if (results.length < limit) {
        flush();
    }

    return results;
};
