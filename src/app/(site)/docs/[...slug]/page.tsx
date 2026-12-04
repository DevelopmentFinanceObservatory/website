import type { Metadata } from 'next';
import { notFound, permanentRedirect } from 'next/navigation';

import Docs from '@/components/organisms/Docs/Docs';
import DocsEssayIndex from '@/components/organisms/DocsShell/DocsEssayIndex';
import DocsShell from '@/components/organisms/DocsShell/DocsShell';
import DocsShellPage from '@/components/organisms/DocsShell/DocsShellPage';
import { docsHref } from '@/lib/docs/href';
import { docsLayout } from '@/lib/docs/layout/current';
import { docsNavTree } from '@/lib/docs/layout/navTree';
import { tabListOf } from '@/lib/docs/layout/tabs';
import { heldApiReference } from '@/lib/docs/reference/served';
import { ESSAYS_FEED_URL, essays, essaysFeedServed } from '@/lib/docs/source/essays';
import { patternOf, patterns } from '@/lib/docs/source/patterns';
import { docsCorpus } from '@/lib/docs/source/source';

type DocsPageProps = { params: Promise<{ slug: string[] }> };

// The corpus is the version the docs bucket's pointer names at request time
// (docsCorpus), so every page renders per request; a path the live version
// neither holds nor redirects is a 404.
export const dynamic = 'force-dynamic';

export const generateMetadata = async ({ params }: DocsPageProps): Promise<Metadata> => {
    const corpus = await docsCorpus();
    const page = corpus.source.getPage((await params).slug);

    if (!page) {
        return {};
    }

    return {
        title: corpus.titleOf(page),
        description: page.data.description,
        alternates: {
            types: {
                'text/markdown': `${page.url}.md`,
                ...(page.data.frontmatter.template === 'essay-index' &&
                    essaysFeedServed(process.env.DOCS_FUMADOCS) && {
                        'application/rss+xml': ESSAYS_FEED_URL,
                    }),
            },
        },
    };
};

const DocsPage = async ({ params }: DocsPageProps) => {
    const { slug } = await params;
    const corpus = await docsCorpus();
    const moved = corpus.redirect(slug.join('/'));

    if (moved !== undefined) {
        permanentRedirect(docsHref(moved));
    }

    const page = corpus.source.getPage(slug);

    if (!page) {
        notFound();
    }

    // The page picks its whole shell: Next keeps a shared layout across client
    // navigations, so a layout that chose apart from the page could pair a
    // classic shell with a Fumadocs page after a DOCS_FUMADOCS or cookie
    // change. Fumadocs holds the page in its own <main>.
    if ((await docsLayout()) === 'fumadocs') {
        const nav = docsNavTree(corpus, heldApiReference()?.folder);

        return (
            <DocsShell nav={nav}>
                {page.data.frontmatter.template === 'essay-index' ? (
                    <DocsEssayIndex page={page} essays={essays(corpus)} />
                ) : (
                    <DocsShellPage
                        page={page}
                        pattern={patternOf(corpus, page)}
                        patterns={
                            page.data.frontmatter.template === 'pattern-index'
                                ? patterns(corpus)
                                : undefined
                        }
                        tabList={
                            page.data.frontmatter.template === 'tab-index'
                                ? tabListOf(nav.tree, page.url)
                                : undefined
                        }
                    />
                )}
            </DocsShell>
        );
    }

    return (
        <main>
            <Docs corpus={corpus} page={page} />
        </main>
    );
};

export default DocsPage;
