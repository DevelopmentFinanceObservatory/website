import { logWarning, type DocsCorpus, type DocsSourcePage } from './source.ts';

/**
 * Build with the DFO's patterns: corpus pages whose front matter sets
 * `template: pattern` (dfo-docs docs/contracts/docs-corpus.md, "Patterns").
 * `build/patterns/index.md` sets `template: pattern-index` and lists them.
 * A pattern's `blocks` name the pages it combines by path, and the page
 * links each by its title.
 */

export type PatternBlock = { title: string; url: string };

export type Pattern = {
    page: DocsSourcePage;
    title: string;
    description: string | undefined;
    url: string;
    draft: boolean;
    blocks: PatternBlock[];
};

/** The pages `paths` name, by title, in their order. The dfo-docs build
 *  refuses a block that names no page; one the site cannot find is left out
 *  and logged as `docs_pattern_blocks_dropped`. */
const blocksOf = (
    { source }: DocsCorpus,
    patternUrl: string,
    paths: readonly string[],
): PatternBlock[] => {
    const blocks: PatternBlock[] = [];
    const missing: string[] = [];

    for (const blockPath of new Set(paths)) {
        const page = source.getPage(blockPath.split('/'));

        if (page) {
            blocks.push({ title: page.data.title, url: page.url });
        } else {
            missing.push(blockPath);
        }
    }

    if (missing.length > 0) {
        logWarning('docs_pattern_blocks_dropped', { url: patternUrl, paths: missing });
    }

    return blocks;
};

/** The page as a pattern, or undefined when it is none. */
export const patternOf = (corpus: DocsCorpus, page: DocsSourcePage): Pattern | undefined => {
    const { frontmatter } = page.data;

    if (frontmatter.template !== 'pattern') {
        return undefined;
    }

    return {
        page,
        title: page.data.title,
        description: page.data.description,
        url: page.url,
        draft: frontmatter.status === 'draft',
        blocks: blocksOf(corpus, page.url, frontmatter.blocks ?? []),
    };
};

/** Every pattern in the corpus, by title. */
export const patterns = (corpus: DocsCorpus): Pattern[] =>
    corpus.source
        .getPages()
        .flatMap((page) => patternOf(corpus, page) ?? [])
        .sort((a, b) => a.title.localeCompare(b.title));
