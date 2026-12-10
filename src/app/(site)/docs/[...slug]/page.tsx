import type { Metadata } from 'next';
import { notFound, permanentRedirect } from 'next/navigation';

import DocsEssayIndex from '@/components/organisms/DocsShell/DocsEssayIndex';
import DocsShell from '@/components/organisms/DocsShell/DocsShell';
import DocsShellPage from '@/components/organisms/DocsShell/DocsShellPage';
import JsonLd from '@/components/atoms/JsonLd/JsonLd';
import { docsHref } from '@/lib/docs/href';
import { docsNavTree } from '@/lib/docs/layout/navTree';
import { tabListOf } from '@/lib/docs/layout/tabs';
import { heldApiReference } from '@/lib/docs/reference/served';
import { docsPageMetadata, docsStructuredData } from '@/lib/docs/share';
import { essays } from '@/lib/docs/source/essays';
import { patternOf, patterns } from '@/lib/docs/source/patterns';
import { docsCorpus } from '@/lib/docs/source/source';
import { requestOrigin } from '@/lib/requestOrigin';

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

    return docsPageMetadata(corpus, page, await requestOrigin());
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

    const nav = docsNavTree(corpus, heldApiReference()?.folder);

    // Fumadocs holds the page in its own <main>.
    return (
        <>
            <JsonLd data={docsStructuredData(corpus, page)} />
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
        </>
    );
};

export default DocsPage;
