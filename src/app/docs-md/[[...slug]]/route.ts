import { docsRoute, logDocsRead } from '@/lib/docs/llms/log';
import { docsCorpus, docsTwin } from '@/lib/docs/source/source';
import { twinHref } from '@/lib/docs/source/twin';

// The Markdown twin beside every docs page, for crawlers and agents: a rewrite
// in next.config.ts maps /docs/<path>.md (and /docs.md) here. Dynamic so each
// read reaches the request log.
export const dynamic = 'force-dynamic';

export const GET = docsRoute(
    async (request: Request, { params }: { params: Promise<{ slug?: string[] }> }) => {
        const slug = (await params).slug ?? [];
        const corpus = await docsCorpus();
        // A moved page's twin moves with it (corpus.json `redirects`).
        const moved = corpus.redirect(slug.join('/'));

        if (moved !== undefined) {
            logDocsRead(request, 308);

            return new Response(null, { status: 308, headers: { Location: twinHref(moved) } });
        }

        const page = corpus.source.getPage(slug);
        const status = page ? 200 : 404;

        logDocsRead(request, status);

        if (!page) {
            return new Response('Not found', { status });
        }

        return new Response(docsTwin(page, corpus), {
            headers: {
                'Content-Type': 'text/markdown; charset=utf-8',
                'X-Content-Type-Options': 'nosniff',
            },
        });
    },
);
