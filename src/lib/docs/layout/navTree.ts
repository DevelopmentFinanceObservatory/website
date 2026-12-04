import type * as PageTree from 'fumadocs-core/page-tree';

import { withApiReference } from '../reference/reference.ts';
import type { DocsCorpus } from '../source/source.ts';
import { tabbedTree } from './tabs.ts';

export type DocsNavTree = ReturnType<typeof tabbedTree>;

/**
 * The sidebar tree and the tab row of `corpus`, with the API reference's
 * group (`apiFolder`, the held reference's folder) in the Reference tab. The
 * docs shell draws it, and a tab-index page lists from it on the page and in
 * its Markdown twin, so the three agree.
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
