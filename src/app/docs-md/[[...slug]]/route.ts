import { logDocsRead } from '@/lib/docs/llms/log';
import { docsCorpus, docsTwin } from '@/lib/docs/source/source';

// The Markdown twin beside every docs page, for crawlers and agents: a rewrite
// in next.config.ts maps /docs/<path>.md (and /docs.md) here. Dynamic so each
// read reaches the request log.
export const dynamic = 'force-dynamic';

export const GET = async (
    request: Request,
    { params }: { params: Promise<{ slug?: string[] }> },
) => {
    const page = (await docsCorpus()).source.getPage((await params).slug ?? []);
    const status = page ? 200 : 404;

    logDocsRead(request, status);

    if (!page) {
        return new Response('Not found', { status });
    }

    return new Response(docsTwin(page), {
        headers: {
            'Content-Type': 'text/markdown; charset=utf-8',
            'X-Content-Type-Options': 'nosniff',
        },
    });
};
