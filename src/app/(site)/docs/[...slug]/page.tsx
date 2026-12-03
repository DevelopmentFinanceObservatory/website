import type { Metadata } from 'next';
import { notFound, permanentRedirect } from 'next/navigation';

import Docs from '@/components/organisms/Docs/Docs';
import { docsHref } from '@/lib/docs/href';
import { docsCorpus } from '@/lib/docs/source/source';

type DocsPageProps = { params: Promise<{ slug: string[] }> };

// Every corpus page and every redirect source is known at build; anything
// else is a 404. (/docs/status is its own route.)
export const dynamicParams = false;

export const generateStaticParams = async () => {
    const corpus = await docsCorpus();

    return [
        ...corpus.source
            .getPages()
            .map((page) => page.slugs)
            .filter((slugs) => slugs.length),
        ...corpus.redirectPaths.map((pagePath) => pagePath.split('/')),
    ].map((slug) => ({ slug }));
};

export const generateMetadata = async ({ params }: DocsPageProps): Promise<Metadata> => {
    const corpus = await docsCorpus();
    const page = corpus.source.getPage((await params).slug);

    if (!page) {
        return {};
    }

    return {
        title: corpus.titleOf(page),
        description: page.data.description,
        ...(page.data.frontmatter.kind !== 'external' && {
            alternates: { types: { 'text/markdown': `${page.url}.md` } },
        }),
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

    return (
        <main>
            <Docs corpus={corpus} page={page} />
        </main>
    );
};

export default DocsPage;
