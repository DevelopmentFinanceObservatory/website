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
 * Docs search over one corpus: Fumadocs' search server (an in-memory
 * zbsearch index of page titles, headings and passages) built from every
 * page's structured data, with each passage cleaned to prose (passageText).
 * The API reference's operations join the index as one page each, with
 * their method, path, summary and description. One index is built per
 * corpus object and operation list, and kept while both live, so a corpus
 * that docsCorpus() swaps for a new version, or a reference rebuilt from a
 * new API document, gets a new index on its first search, and the old one
 * goes with the old objects.
 *
 * The index finds candidate pages in BM25 order, which favours the shortest
 * record holding a word. searchDocs ranks them again by where the query
 * matched (rankOf), so a page named for the query comes before a page that
 * mentions it in passing.
 */

/** One matched section of a page. */
export type DocsSearchSection = {
    /** The page's URL with the section's heading anchor, or the bare URL above the first heading. */
    url: string;
    /** The headings from the first below the page title down to the section's own; empty above the first heading. */
    path: string[];
    /** Plain prose of about EXCERPT_LENGTH characters around the match. */
    excerpt: string;
};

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
    /** The page's best sections, best first, at most MAX_SECTIONS; the first is `heading` and `excerpt`. */
    sections: DocsSearchSection[];
};

type PageEntry = {
    title: string;
    /** The page's front matter `keywords`, which search matches as it matches the title. */
    keywords: string[];
    url: string;
    section: string | null;
    /** Heading text by heading id. */
    headings: Map<string, string>;
    /** Heading path by heading id. */
    paths: Map<string, string[]>;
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
 * at most HITS_PER_PAGE of its best hits. A section can take two hits, its
 * heading and its passage, so HITS_PER_PAGE holds MAX_SECTIONS sections.
 */
export const MAX_SECTIONS = 3;
const HITS_PER_PAGE = 2 * MAX_SECTIONS;
const RECORDS_PER_PAGE = HITS_PER_PAGE + 1;

/** The pages asked of the index before ranking, so a page the index ranks low can still rise. */
const CANDIDATE_PAGES = 40;

/**
 * The places a query can match on a page, best first: the title (with the
 * page's keywords), a heading, the description, a passage.
 */
const TIER = { title: 0, heading: 1, description: 2, passage: 3, none: 4 } as const;

/**
 * Words a ranking leaves out of a query of several words, so "how to cite"
 * ranks by "cite". A query of these words alone keeps them.
 */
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

/** The external package docs and the Technical blog, which follow DFO's own pages on a tie. */
const SECONDARY_URLS = ['/docs/tools', ESSAYS_URL];

/** The section the API reference's operations list under. */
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
            // The page record holds the keywords beside the title, so a
            // keyword alone finds the page.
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

// An operation's page: its title, then its method and path and its
// description as passages above the first heading.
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

    // The first search awaits the database Fumadocs builds; build it here so
    // a broken corpus fails the index and the next search tries again.
    await server.search('', { limit: 1 });

    return {
        search: server.search,
        pages: new Map(built.map(({ entry }) => [entry.url, entry])),
    };
};

/**
 * The search index of `corpus` and the API reference's `operations`, built
 * on first use and kept with the two objects.
 */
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
    // Every empty list shares one index.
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

/** The anchor of a record URL (`/docs/a#b` → `b`), `''` for none. */
const anchorOf = (url: string): string => {
    const at = url.indexOf('#');

    return at === -1 ? '' : url.slice(at + 1);
};

/**
 * The text of a section whose heading matched with no passage of its own: the
 * first passage under the heading, else under its nearest following
 * subheading, else the page description, else the page's first passage.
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

/** A page the index found, with its best hits in the index's order. */
type Candidate = { entry: PageEntry; hits: SearchHit[] };

/** How a candidate ranks: compared field by field, smaller first. */
type Rank = { missing: number; tier: number; secondary: number; order: number };

/**
 * The query's words a ranking counts: queryTerms without RANK_STOPWORDS,
 * or all of them when nothing else is left.
 */
const rankTerms = (query: string): string[] => {
    const terms = queryTerms(query);
    const kept = terms.filter((term) => !RANK_STOPWORDS.has(term));

    return kept.length > 0 ? kept : terms;
};

const isSecondary = (url: string): boolean =>
    SECONDARY_URLS.some((prefix) => url === prefix || url.startsWith(`${prefix}/`));

/**
 * A candidate's rank. Its best place is the field holding the most query
 * words, and of those the best tier (TIER), so a title holding every word
 * comes before a title holding some. The external package docs and the
 * Technical blog follow DFO's pages that match as well, and the index's
 * BM25 order (`order`) settles the rest.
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

/** A candidate as a result: its sections from its hits, best first. */
const resultOf = ({ entry, hits }: Candidate, query: string): DocsSearchResult => {
    // The best-ranked text hit under an anchor gives its excerpt; a heading
    // hit holds its slot until a passage arrives.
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

/**
 * The pages of `corpus` that match `query`, best first (rankOf), at most
 * `limit`. Each result lists up to MAX_SECTIONS sections of its page, best
 * first. A matched passage gives its excerpt and heading path; a matched
 * heading gives the heading and the first passage under it; a matched title
 * gives the description or the first passage. A heading and a passage under
 * it make one section, shown with the passage's text. `operations` are the
 * API reference's, searched beside the corpus.
 */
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
