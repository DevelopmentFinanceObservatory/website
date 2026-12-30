import { docsNavTree } from '@/lib/docs/layout/navTree';
import { docsRoute, logDocsRead } from '@/lib/docs/llms/log';
import {
    apiReferenceServed,
    indexTwin,
    movedOperation,
    operationAt,
    operationTwin,
    referenceSlugs,
} from '@/lib/docs/reference/reference';
import {
    apiReference,
    apiReferenceUnavailable,
    servedApiFolder,
} from '@/lib/docs/reference/served';
import { docsCorpus, docsTwin } from '@/lib/docs/source/source';
import { twinHref } from '@/lib/docs/source/twin';

// The Markdown twin beside every docs page, for crawlers and agents: a rewrite
// in next.config.ts maps /docs/<path>.md (and /docs.md) here. An API
// reference page's twin comes from the API document (src/lib/docs/reference),
// and answers 503 while no reference is built; a path the built reference
// lacks falls through to the corpus. Dynamic so each read reaches the
// request log.
export const dynamic = 'force-dynamic';

const markdown = (text: string): Response =>
    new Response(text, {
        headers: {
            'Content-Type': 'text/markdown; charset=utf-8',
            'X-Content-Type-Options': 'nosniff',
        },
    });

export const GET = docsRoute(
    async (request: Request, { params }: { params: Promise<{ slug?: string[] }> }) => {
        const slug = (await params).slug ?? [];
        const operationSlugs = referenceSlugs(slug);

        if (operationSlugs && apiReferenceServed(process.env)) {
            const reference = await apiReference();

            if (!reference) {
                logDocsRead(request, 503);

                return apiReferenceUnavailable();
            }

            const operation = operationAt(reference, operationSlugs);

            if (operationSlugs.length === 0 || operation) {
                logDocsRead(request, 200);

                return markdown(
                    operation ? operationTwin(reference.document, operation) : indexTwin(reference),
                );
            }

            const successor = movedOperation(operationSlugs);

            if (successor) {
                logDocsRead(request, 308);

                return new Response(null, {
                    status: 308,
                    headers: { Location: `${successor}.md` },
                });
            }
        }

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

        return markdown(docsTwin(page, docsNavTree(corpus, servedApiFolder()).tree));
    },
);
