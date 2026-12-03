import 'server-only';

import { setImmediate as yieldToEventLoop } from 'node:timers/promises';

import type { ReactElement } from 'react';

import { renderMarkdown } from './Markdown';

import type { DocsCorpus, DocsSourcePage } from '@/lib/docs/source/source';

/**
 * Each page's rendered Markdown, kept per corpus version and page path. The
 * map goes with its corpus when docsCorpus() moves to a new version.
 *
 * The docs pointer renders every page of a version before it goes live
 * (renderCorpusPages, passed in by source.ts), and that check can run in a
 * route handler's bundle, which holds its own copy of this module. The map
 * lives on globalThis, so the page bundle serves what the check rendered.
 */
const RENDERED = Symbol.for('dfo.docs.rendered');
const rendered = ((globalThis as { [RENDERED]?: WeakMap<DocsCorpus, Map<string, ReactElement>> })[
    RENDERED
] ??= new WeakMap());

const byPathOf = (corpus: DocsCorpus): Map<string, ReactElement> => {
    let byPath = rendered.get(corpus);

    if (!byPath) {
        byPath = new Map();
        rendered.set(corpus, byPath);
    }

    return byPath;
};

/** The body of `page` as Docs renders it, rendered once per version. */
export const pageBody = (corpus: DocsCorpus, page: DocsSourcePage): ReactElement => {
    const byPath = byPathOf(corpus);
    let body = byPath.get(page.path);

    if (!body) {
        body = renderMarkdown(page.path, page.data.content);
        byPath.set(page.path, body);
    }

    return body;
};

/** Renders every page of `corpus` that Docs renders a body for, and throws
 *  when one fails. The check runs on the request thread, so it yields to the
 *  event loop after each page. */
export const renderCorpusPages = async (corpus: DocsCorpus): Promise<void> => {
    for (const page of corpus.source.getPages()) {
        if (page.data.frontmatter.kind !== 'external') {
            pageBody(corpus, page);
            await yieldToEventLoop();
        }
    }
};
