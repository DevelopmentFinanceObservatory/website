import { initAdvancedSearch, type AdvancedIndex } from 'fumadocs-core/search/server';

import type { ApiOperation } from '../reference/reference.ts';
import { ESSAYS_URL } from '../source/essays.ts';
import type { DocsCorpus, DocsSourcePage } from '../source/source.ts';

import {
    EXCERPT_LENGTH,
    excerptOf,
    headingPaths,
    passageText,
    queryTerms,
    termsIn,
} from './text.ts';

/**
 * One index is built per corpus object and operation list and kept while both live, so a new corpus
 * version gets a new index on its first search. The index finds candidates in BM25 order, which
 * favours the shortest record with a word, so searchDocs ranks them again by where the query
 * matched.
 */

export type DocsSearchSection = {
    url: string;
    path: string[];
    excerpt: string;
};

export type DocsSearchResult = {
    title: string;
    url: string;
    twin: string;
    section: string | null;
    heading: string | null;
    excerpt: string;
    sections: DocsSearchSection[];
};

type PageEntry = {
    title: string;
    keywords: string[];
    url: string;
    section: string | null;
    headings: Map<string, string>;
    paths: Map<string, string[]>;
    firstPassage: Map<string, string>;
    description: string;
};

type CorpusIndex = {
    search: ReturnType<typeof initAdvancedSearch>['search'];
    pages: Map<string, PageEntry>;
};

/**
 * Fumadocs' `limit` counts records, a page and its passages alike. A section can take two hits, its
 * heading and its passage.
 */
export const MAX_SECTIONS = 3;
const HITS_PER_PAGE = 2 * MAX_SECTIONS;
const RECORDS_PER_PAGE = HITS_PER_PAGE + 1;

/** Asked of the index before ranking, so a page the index ranks low can still rise. */
const CANDIDATE_PAGES = 40;

const TIER = { title: 0, heading: 1, description: 2, passage: 3, none: 4 } as const;

/** Left out of a query with other words, so "how to cite" ranks by "cite". */
const RANK_STOPWORDS = new Set([
    'a',
    'an',
    'and',
    'are',
    'as',
    'at',
    'be',
    'by',
    'can',
    'do',
    'does',
    'for',
    'from',
    'how',
    'i',
    'in',
    'is',
    'it',
    'my',
    'of',
    'on',
    'or',
    'the',
    'this',
    'to',
    'what',
    'which',
    'with',
]);

/** These follow DFO's own pages on a tie. */
const SECONDARY_URLS = ['/docs/tools', ESSAYS_URL];

export const API_SEARCH_SECTION = 'Reference';

const NO_OPERATIONS: readonly ApiOperation[] = [];

const indexes = new WeakMap<DocsCorpus, WeakMap<readonly ApiOperation[], Promise<CorpusIndex>>>();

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
    const keywords = page.data.frontmatter.keywords ?? [];

    return {
        index: {
            id: page.url,
            title: [page.data.title, ...keywords].join(' '),
            description: description || undefined,
            url: page.url,
            breadcrumbs: trail.slice(1).map((crumb) => crumb.title),
            structuredData: { headings, contents },
        },
        entry: {
            title: page.data.title,
            keywords,
            url: page.url,
            section: trail[1]?.title ?? null,
            headings: new Map(headings.map(({ id, content }) => [id, content])),
            paths: headingPaths(page.data.content, headings),
            firstPassage,
            description,
        },
    };
};

const operationIndex = (operation: ApiOperation): { index: AdvancedIndex; entry: PageEntry } => {
    const signature = `${operation.method.toUpperCase()} ${operation.path}`;
    const description = passageText(operation.description ?? '');
    const contents = [signature, description]
        .filter(Boolean)
        .map((content) => ({ heading: undefined, content }));

    return {
        index: {
            id: operation.url,
            title: operation.title,
            description: description || undefined,
            url: operation.url,
            breadcrumbs: [API_SEARCH_SECTION, 'API', operation.surface],
            structuredData: { headings: [], contents },
        },
        entry: {
            title: operation.title,
            keywords: [],
            url: operation.url,
            section: API_SEARCH_SECTION,
            headings: new Map(),
            paths: new Map(),
            firstPassage: new Map([['', signature]]),
            description: description || signature,
        },
    };
};

const buildIndex = async (
    corpus: DocsCorpus,
    operations: readonly ApiOperation[],
): Promise<CorpusIndex> => {
    const built = [
        ...(await Promise.all(corpus.source.getPages().map((page) => pageIndex(corpus, page)))),
        ...operations.map(operationIndex),
    ];
    const server = initAdvancedSearch({
        indexes: built.map(({ index }) => index),
        search: { groupBy: { properties: ['page_id'], maxResult: HITS_PER_PAGE } },
    });

    // Builds Fumadocs' database here, so a broken corpus fails the index and the next search tries
    // again.
    await server.search('', { limit: 1 });

    return {
        search: server.search,
        pages: new Map(built.map(({ entry }) => [entry.url, entry])),
    };
};

export const docsSearchIndex = (
    corpus: DocsCorpus,
    operations: readonly ApiOperation[] = NO_OPERATIONS,
): Promise<CorpusIndex> => {
    let byOperations = indexes.get(corpus);

    if (!byOperations) {
        byOperations = new WeakMap();
        indexes.set(corpus, byOperations);
    }

    const kept = byOperations;
    const key = operations.length > 0 ? operations : NO_OPERATIONS;
    let index = kept.get(key);

    if (!index) {
        const built = buildIndex(corpus, key);

        index = built;
        kept.set(key, built);
        built.catch(() => {
            if (kept.get(key) === built) {
                kept.delete(key);
            }
        });
    }

    return index;
};

const anchorOf = (url: string): string => {
    const at = url.indexOf('#');

    return at === -1 ? '' : url.slice(at + 1);
};

/**
 * For a heading that matched with no passage below it: the first passage under its nearest
 * following subheading, else the page description, else the page's first passage.
 */
const fallbackText = (entry: PageEntry, anchor: string): string => {
    const own = entry.firstPassage.get(anchor);

    if (own) {
        return own;
    }

    const ids = [...entry.headings.keys()];
    const at = ids.indexOf(anchor);
    const following = at === -1 ? [] : ids.slice(at + 1);
    const below = following.find((id) => entry.firstPassage.has(id));

    return (
        (below === undefined ? undefined : entry.firstPassage.get(below)) ||
        entry.description ||
        entry.firstPassage.values().next().value ||
        ''
    );
};

type SearchHit = Awaited<ReturnType<CorpusIndex['search']>>[number];

type Candidate = { entry: PageEntry; hits: SearchHit[] };

type Rank = { missing: number; tier: number; secondary: number; order: number };

const rankTerms = (query: string): string[] => {
    const terms = queryTerms(query);
    const kept = terms.filter((term) => !RANK_STOPWORDS.has(term));

    return kept.length > 0 ? kept : terms;
};

const isSecondary = (url: string): boolean =>
    SECONDARY_URLS.some((prefix) => url === prefix || url.startsWith(`${prefix}/`));

/**
 * The field with the most query words comes first, and of those the best tier, so a title with
 * every word comes before a title with some.
 */
const rankOf = ({ entry, hits }: Candidate, terms: string[], order: number): Rank => {
    const fields: [number, string][] = [
        [TIER.title, [entry.title, ...entry.keywords].join(' ')],
        ...[...entry.headings.values()].map((heading): [number, string] => [TIER.heading, heading]),
        [TIER.description, entry.description],
        ...hits
            .filter((hit) => hit.type === 'text')
            .map((hit): [number, string] => [TIER.passage, hit.content]),
    ];
    let best = { found: 0, tier: TIER.none as number };

    for (const [tier, text] of fields) {
        const found = termsIn(text, terms);

        if (found > best.found || (found > 0 && found === best.found && tier < best.tier)) {
            best = { found, tier };
        }
    }

    return {
        missing: terms.length - best.found,
        tier: best.tier,
        secondary: isSecondary(entry.url) ? 1 : 0,
        order,
    };
};

const byRank = (a: Rank, b: Rank): number =>
    a.missing - b.missing || a.tier - b.tier || a.secondary - b.secondary || a.order - b.order;

const resultOf = ({ entry, hits }: Candidate, query: string): DocsSearchResult => {
    const byAnchor = new Map<string, { text: string; passage: boolean }>();

    for (const hit of hits) {
        const anchor = anchorOf(hit.url);
        const held = byAnchor.get(anchor);

        if (hit.type === 'text') {
            if (!held?.passage) {
                byAnchor.set(anchor, { text: hit.content, passage: true });
            }
        } else if (!held) {
            byAnchor.set(anchor, { text: '', passage: false });
        }
    }

    if (byAnchor.size === 0) {
        byAnchor.set('', {
            text: entry.description || entry.firstPassage.values().next().value || '',
            passage: false,
        });
    }

    const sections = [...byAnchor]
        .slice(0, MAX_SECTIONS)
        .map(([anchor, { text }]): DocsSearchSection => ({
            url: anchor ? `${entry.url}#${anchor}` : entry.url,
            path: entry.paths.get(anchor) ?? [],
            excerpt: excerptOf(text || fallbackText(entry, anchor), query, EXCERPT_LENGTH),
        }));
    const [best] = sections;
    const bestAnchor = best ? anchorOf(best.url) : '';

    return {
        title: entry.title,
        url: best?.url ?? entry.url,
        twin: `${entry.url}.md`,
        section: entry.section,
        heading: entry.headings.get(bestAnchor) ?? null,
        excerpt: best?.excerpt ?? '',
        sections,
    };
};

export const searchDocs = async (
    corpus: DocsCorpus,
    query: string,
    limit: number,
    operations: readonly ApiOperation[] = NO_OPERATIONS,
): Promise<DocsSearchResult[]> => {
    const { search, pages } = await docsSearchIndex(corpus, operations);
    const records = await search(query, {
        limit: Math.max(limit, CANDIDATE_PAGES) * RECORDS_PER_PAGE,
    });
    const candidates: Candidate[] = [];
    let current: Candidate | undefined;

    for (const record of records) {
        if (record.type === 'page') {
            const entry = pages.get(record.url);

            current = entry ? { entry, hits: [] } : undefined;

            if (current) {
                candidates.push(current);
            }
        } else {
            current?.hits.push(record);
        }
    }

    const terms = rankTerms(query);

    return candidates
        .map((candidate, order) => ({ candidate, rank: rankOf(candidate, terms, order) }))
        .toSorted((a, b) => byRank(a.rank, b.rank))
        .slice(0, limit)
        .map(({ candidate }) => resultOf(candidate, query));
};
