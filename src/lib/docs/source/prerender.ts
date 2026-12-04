import { setImmediate as yieldToEventLoop } from 'node:timers/promises';

import type { DocsCorpus, DocsSourcePage } from './source.ts';

/**
 * The check a corpus version passes before it goes live: every page body the
 * docs pages draw is rendered, and one that fails refuses the version. The
 * renderer is passed in, so `node --test` can run the loop with a renderer it
 * can load; the site passes `prerenderPageBody` (DocsShell/pageBody.tsx).
 */

/** Renders one page's body, and rejects when it fails. */
export type PageRenderer = (page: DocsSourcePage) => Promise<void>;

const messageOf = (error: unknown): string =>
    error instanceof Error ? error.message : String(error);

/** Renders the body of every page of `corpus` that has one (an external
 *  package's page has none), one at a time, and rejects naming the first
 *  page that fails. The check runs on the request thread, so it yields to the
 *  event loop after each page. */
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
