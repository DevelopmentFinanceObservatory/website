import { docsRoute, textResponse } from '@/lib/docs/llms/log';
import { essaysFeed } from '@/lib/docs/source/essays';
import { docsCorpus } from '@/lib/docs/source/source';

// Dynamic so each read reaches the request log.
export const dynamic = 'force-dynamic';

export const GET = docsRoute(async (request: Request) =>
    textResponse(request, essaysFeed(await docsCorpus()), 'application/rss+xml; charset=utf-8'),
);
