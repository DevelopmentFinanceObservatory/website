import type * as PageTree from 'fumadocs-core/page-tree';

import { SITE_ORIGIN } from '../../site.ts';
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

    // An unfinished essay (status: draft) says so, as the docs pages do.
    const draft =
        page.data.frontmatter.template === 'essay' && page.data.frontmatter.status === 'draft'
            ? 'Draft: '
            : '';

    return `- ${draft}[${page.data.title}](${SITE_ORIGIN}${twinPath(page)})${description ? `: ${description}` : ''}`;
};

const sectionTitle = (corpus: DocsCorpus, slug: string, pages: DocsSourcePage[]): string =>
    pages.find((page) => page.url === `/docs/${slug}`)?.data.title ??
    corpus.source.getPage([slug])?.data.title ??
    slug.charAt(0).toUpperCase() + slug.slice(1).replace(/-/g, ' ');

/** /llms.txt: the preface, then every page as title, twin URL and description. */
export const llmsIndex = (corpus: DocsCorpus): string => {
    const home = corpus.source.getPage([]);
    const groups = sections(corpus).map(({ slug, pages }) =>
        [`## ${sectionTitle(corpus, slug, pages)}`, ...pages.map(entry)].join('\n'),
    );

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

/** Every twin of `pages`, one after another. */
const join = (corpus: DocsCorpus, pages: DocsSourcePage[]): string =>
    pages.map((page) => docsTwin(page, corpus).trimEnd()).join('\n\n---\n\n') + '\n';

/** /llms-full.txt: every twin in the corpus. */
export const llmsFullAll = (corpus: DocsCorpus): string => join(corpus, orderedPages(corpus));

/** /docs/<section>/llms-full.txt: the twins of one section, or undefined for an unknown one. */
export const llmsFullSection = (corpus: DocsCorpus, slug: string): string | undefined => {
    const section = sections(corpus).find((candidate) => candidate.slug === slug);

    return section && join(corpus, section.pages);
};
