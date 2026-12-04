import type * as PageTree from 'fumadocs-core/page-tree';

import { SITE_ORIGIN } from '../../site.ts';
import { docsNavTree } from '../layout/navTree.ts';
import type { ApiOperation } from '../reference/reference.ts';
import { docsTwin, navUrl, type DocsCorpus, type DocsSourcePage } from '../source/source.ts';
import { LLMS_PREFACE, LLMS_SUMMARY, LLMS_TITLE } from './preface.ts';

/** The twin's path beside a page: `/docs/<path>.md`, and `/docs.md` for the home page. */
export const twinPath = (page: DocsSourcePage): string => `${page.url}.md`;

/** The section a page belongs to, its first path segment; the home page has none. */
export const sectionOf = (page: DocsSourcePage): string | undefined => page.slugs[0];

/** Every page in the order of the nav tree, folder index first, then any page
 *  the tree leaves out. The tree lists an external package's page by its
 *  external URL (navUrl), so tree entries match pages through navUrl. */
export const orderedPages = ({ source }: DocsCorpus): DocsSourcePage[] => {
    const all = source.getPages();
    const byNavUrl = new Map(all.map((page) => [navUrl(page), page]));
    const pages = new Set<DocsSourcePage>();

    const add = (url: string) => {
        const page = byNavUrl.get(url);

        if (page) {
            pages.add(page);
        }
    };

    const walk = (nodes: PageTree.Node[]) => {
        for (const node of nodes) {
            if (node.type === 'page') {
                add(node.url);
            } else if (node.type === 'folder') {
                if (node.index) {
                    add(node.index.url);
                }

                walk(node.children);
            }
        }
    };

    walk(source.getPageTree().children);
    all.forEach((page) => pages.add(page));

    return [...pages];
};

/** The sections of the corpus in nav order, each with its pages. */
export const sections = (corpus: DocsCorpus): { slug: string; pages: DocsSourcePage[] }[] => {
    const bySlug = new Map<string, DocsSourcePage[]>();

    for (const page of orderedPages(corpus)) {
        const slug = sectionOf(page);

        if (slug) {
            bySlug.set(slug, [...(bySlug.get(slug) ?? []), page]);
        }
    }

    return [...bySlug].map(([slug, pages]) => ({ slug, pages }));
};

const oneLine = (text: string | undefined): string => (text ?? '').replace(/\s+/g, ' ').trim();

const entry = (page: DocsSourcePage): string => {
    const description = oneLine(page.data.description);

    // An unfinished essay or pattern (status: draft) says so, as the docs pages do.
    const draft = page.data.frontmatter.status === 'draft' ? 'Draft: ' : '';

    return `- ${draft}[${page.data.title}](${SITE_ORIGIN}${twinPath(page)})${description ? `: ${description}` : ''}`;
};

const sectionTitle = (corpus: DocsCorpus, slug: string, pages: DocsSourcePage[]): string =>
    pages.find((page) => page.url === `/docs/${slug}`)?.data.title ??
    corpus.source.getPage([slug])?.data.title ??
    slug.charAt(0).toUpperCase() + slug.slice(1).replace(/-/g, ' ');

/**
 * The API reference's operations as the llms files list them: the
 * operations, none (`[]`, while the new docs are off), or null while the
 * site has no reference built because the API's document could not be read.
 */
export type LlmsApiOperations = readonly ApiOperation[] | null;

const API_HEADING = '## API reference';

const API_UNAVAILABLE = `The API reference is unavailable right now: the site could not read the API's OpenAPI document. The document is at ${SITE_ORIGIN}/openapi.json.`;

const methodAndPath = (operation: ApiOperation): string =>
    `\`${operation.method.toUpperCase()} ${operation.path}\``;

const apiEntry = (operation: ApiOperation): string =>
    `- [${operation.title}](${SITE_ORIGIN}${operation.url}.md): ${methodAndPath(operation)}`;

/**
 * /llms.txt: the preface, then every page as title, twin URL and
 * description, and last the API reference's operations (`api`), each as
 * title, twin URL, method and path.
 */
export const llmsIndex = (corpus: DocsCorpus, api: LlmsApiOperations = []): string => {
    const home = corpus.source.getPage([]);
    const groups = sections(corpus).map(({ slug, pages }) =>
        [`## ${sectionTitle(corpus, slug, pages)}`, ...pages.map(entry)].join('\n'),
    );

    if (api === null) {
        groups.push([API_HEADING, API_UNAVAILABLE].join('\n\n'));
    } else if (api.length > 0) {
        groups.push([API_HEADING, ...api.map(apiEntry)].join('\n'));
    }

    return (
        [
            `# ${LLMS_TITLE}`,
            `> ${LLMS_SUMMARY}`,
            LLMS_PREFACE,
            ...(home ? [['## Start', entry(home)].join('\n')] : []),
            ...groups,
        ].join('\n\n') + '\n'
    );
};

/** Every twin of `pages` in `corpus`, one after another. A tab-index page's
 *  list reads the nav tree with the API reference's group (`apiFolder`). */
const join = (
    corpus: DocsCorpus,
    pages: DocsSourcePage[],
    apiFolder: PageTree.Folder | undefined,
): string => {
    const { tree } = docsNavTree(corpus, apiFolder);

    return pages.map((page) => docsTwin(page, tree).trimEnd()).join('\n\n---\n\n') + '\n';
};

// An operation in /llms-full.txt: title, method and path, description and
// twin URL. The twin holds the parameters and schemas.
const apiBlock = (operation: ApiOperation): string => {
    const description = oneLine(operation.description);

    return [
        `## ${operation.title}`,
        methodAndPath(operation),
        ...(description ? [description] : []),
        `Parameters and schemas: ${SITE_ORIGIN}${operation.url}.md`,
    ].join('\n\n');
};

const buildFullAll = (
    corpus: DocsCorpus,
    api: LlmsApiOperations,
    apiFolder: PageTree.Folder | undefined,
): string => {
    const docs = join(corpus, orderedPages(corpus), apiFolder);

    if (api !== null && api.length === 0) {
        return docs;
    }

    const blocks = api === null ? [API_UNAVAILABLE] : api.map(apiBlock);

    return `${docs}\n---\n\n${['# API reference', ...blocks].join('\n\n')}\n`;
};

// The last /llms-full.txt, kept for the corpus version and API reference it
// was built from. The text is about 500 KB and costs a few hundred
// milliseconds to build, and a corpus version never changes once loaded.
let fullCache: { key: string; apiFolder: PageTree.Folder | undefined; text: string } | undefined;
let fullBuilds = 0;

/** How many times llmsFullAll has built the text rather than reused it. */
export const llmsFullBuilds = (): number => fullBuilds;

/**
 * /llms-full.txt: every twin in the corpus, then the API reference's
 * operations (`api`) in short (apiBlock). `apiFolder` is the held
 * reference's sidebar group, which a tab-index page's list includes. The text
 * is built once per corpus version, API reference operations and `apiFolder`;
 * one entry is kept.
 */
export const llmsFullAll = (
    corpus: DocsCorpus,
    api: LlmsApiOperations = [],
    apiFolder?: PageTree.Folder,
): string => {
    const key = JSON.stringify([
        corpus.dir,
        corpus.version,
        api?.map(({ url, title, description, method, path }) => [
            url,
            title,
            description,
            method,
            path,
        ]),
    ]);

    if (fullCache?.key !== key || fullCache.apiFolder !== apiFolder) {
        fullBuilds += 1;
        fullCache = { key, apiFolder, text: buildFullAll(corpus, api, apiFolder) };
    }

    return fullCache.text;
};

/** /docs/<section>/llms-full.txt: the twins of one section, or undefined for
 *  an unknown one. `apiFolder` as for llmsFullAll. */
export const llmsFullSection = (
    corpus: DocsCorpus,
    slug: string,
    apiFolder?: PageTree.Folder,
): string | undefined => {
    const section = sections(corpus).find((candidate) => candidate.slug === slug);

    return section && join(corpus, section.pages, apiFolder);
};
