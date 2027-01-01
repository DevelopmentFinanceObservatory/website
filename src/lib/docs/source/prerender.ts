import { setImmediate as yieldToEventLoop } from 'node:timers/promises';

import type { DocsCorpus, DocsSourcePage } from './source.ts';

/** The renderer is passed in, so `node --test` can run the loop with one it can load. */

export type PageRenderer = (page: DocsSourcePage) => Promise<void>;

const messageOf = (error: unknown): string =>
    error instanceof Error ? error.message : String(error);

export const renderCorpusPages = async (
    corpus: DocsCorpus,
    renderPage: PageRenderer,
): Promise<void> => {
    for (const page of corpus.source.getPages()) {
        if (page.data.frontmatter.kind === 'external') {
            continue;
        }

        try {
            await renderPage(page);
        } catch (error) {
            throw new Error(`${page.path} did not render: ${messageOf(error)}`, { cause: error });
        }

        await yieldToEventLoop();
    }
};
