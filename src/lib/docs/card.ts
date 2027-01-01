import 'server-only';

import { shorten } from '../shorten.ts';
import { SITE_NAME } from '../site.ts';
import { docsPathOf, tabIndexOf } from './layout/tabs.ts';
import { essayDay, essayOf } from './source/essays.ts';
import { docsCorpus, type DocsCorpus } from './source/source.ts';

export type DocsCard = {
    kicker: string;
    title: string;
    line?: string;
};

const TITLE_MAX = 90;
const LINE_MAX = 140;
const BLOG_KICKER = 'Technical blog';

export const DOCS_HOME_TITLE = 'Documentation';

export const docsCardOf = (corpus: DocsCorpus, slug: string[]): DocsCard | undefined => {
    if (corpus.redirect(slug.join('/')) !== undefined) {
        return undefined;
    }

    const page = corpus.source.getPage(slug);

    if (!page) {
        return undefined;
    }

    const description = page.data.description
        ? shorten(page.data.description, LINE_MAX)
        : undefined;

    // These two titles say nothing on their own, so both cards name the site.
    if (page.url === '/docs') {
        return { kicker: SITE_NAME, title: DOCS_HOME_TITLE, line: description };
    }

    if (page.data.frontmatter.template === 'essay-index') {
        return { kicker: SITE_NAME, title: shorten(page.data.title, TITLE_MAX), line: description };
    }

    const title = shorten(page.data.title, TITLE_MAX);
    const essay = essayOf(page);

    if (essay) {
        return {
            kicker: BLOG_KICKER,
            title,
            line: shorten(`${essay.author} · ${essayDay(essay)}`, LINE_MAX),
        };
    }

    const tab = corpus.tabs?.[tabIndexOf(docsPathOf(page.url) ?? '', corpus.tabs)];

    return { kicker: tab ? `Docs · ${tab.title}` : 'Docs', title, line: description };
};

export const docsCard = async (slug: string[]): Promise<DocsCard | undefined> => {
    try {
        return docsCardOf(await docsCorpus(), slug);
    } catch (error) {
        console.error('docs_card_unavailable', { slug: slug.join('/'), error: String(error) });

        return undefined;
    }
};
