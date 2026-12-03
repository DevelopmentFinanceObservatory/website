import { docsCorpus, docsTwin } from '@/lib/docs/source/source';

// The Markdown twin beside every docs page, for crawlers and agents: the
// proxy maps /docs/<path>.md (and /docs.md) here. Static — built once per corpus.
export const dynamic = 'force-static';
export const dynamicParams = false;

export const generateStaticParams = async () =>
    (await docsCorpus()).source.getPages().map((page) => ({ slug: page.slugs }));

export const GET = async (
    _request: Request,
    { params }: { params: Promise<{ slug?: string[] }> },
) => {
    const page = (await docsCorpus()).source.getPage((await params).slug ?? []);

    if (!page) {
        return new Response('Not found', { status: 404 });
    }

    return new Response(docsTwin(page), {
        headers: {
            'Content-Type': 'text/markdown; charset=utf-8',
            'X-Content-Type-Options': 'nosniff',
        },
    });
};
