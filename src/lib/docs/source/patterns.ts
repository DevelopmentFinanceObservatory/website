import { logWarning, type DocsCorpus, type DocsSourcePage } from './source.ts';

export type PatternBlock = { title: string; url: string };

export type Pattern = {
    page: DocsSourcePage;
    title: string;
    description: string | undefined;
    url: string;
    draft: boolean;
    blocks: PatternBlock[];
};

/** The docs build refuses a block that names no page. One the site cannot find is left out and
 *  logged. */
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

export const patterns = (corpus: DocsCorpus): Pattern[] =>
    corpus.source
        .getPages()
        .flatMap((page) => patternOf(corpus, page) ?? [])
        .sort((a, b) => a.title.localeCompare(b.title));
