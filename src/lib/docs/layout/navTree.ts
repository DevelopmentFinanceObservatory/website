import type * as PageTree from 'fumadocs-core/page-tree';

import { withApiReference } from '../reference/reference.ts';
import type { DocsCorpus } from '../source/source.ts';
import { tabbedTree } from './tabs.ts';

export type DocsNavTree = ReturnType<typeof tabbedTree>;

/**
 * The docs shell, the tab-index pages and their Markdown twins all list from this tree, so they
 * agree.
 */
export const docsNavTree = (
    corpus: Pick<DocsCorpus, 'source' | 'tabs' | 'version'>,
    apiFolder: PageTree.Folder | undefined,
): DocsNavTree =>
    tabbedTree(
        withApiReference(corpus.source.getPageTree(), apiFolder),
        corpus.tabs,
        corpus.version,
    );
