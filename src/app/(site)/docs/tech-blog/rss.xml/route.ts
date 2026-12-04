import { docsRoute, textResponse } from '@/lib/docs/llms/log';
import { essaysFeed, essaysFeedServed } from '@/lib/docs/source/essays';
import { docsCorpus } from '@/lib/docs/source/source';

// The Technical blog as RSS 2.0, from the live corpus version. It answers 404
// while DOCS_FUMADOCS is off (essaysFeedServed) or the corpus has no blog
// (essaysFeed). Dynamic so each read reaches the request log.
export const dynamic = 'force-dynamic';

export const GET = docsRoute(async (request: Request) =>
    textResponse(
        request,
        essaysFeedServed(process.env.DOCS_FUMADOCS) ? essaysFeed(await docsCorpus()) : undefined,
        'application/rss+xml; charset=utf-8',
    ),
);
