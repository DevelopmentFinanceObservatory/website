import { docsRoute, logDocsRead, textResponse } from '@/lib/docs/llms/log';
import { releasedMarkdown, releasedQuery } from '@/lib/roadmap/released';
import { servedRoadmap } from '@/lib/roadmap/source';

// For agents. Dynamic so each read follows the served corpus version and reaches the log.
export const dynamic = 'force-dynamic';

const unavailable = (request: Request) => {
    logDocsRead(request, 503);

    return new Response('The roadmap is unavailable.', {
        status: 503,
        headers: { 'Retry-After': '60' },
    });
};

export const GET = docsRoute(async (request: Request) => {
    let roadmap;

    try {
        roadmap = await servedRoadmap();
    } catch {
        return unavailable(request);
    }

    if (!roadmap) {
        // servedRoadmap logs roadmap_missing.
        return unavailable(request);
    }

    const query = releasedQuery(new URL(request.url).searchParams, roadmap);

    return textResponse(
        request,
        query ? releasedMarkdown(roadmap, query) : undefined,
        'text/markdown; charset=utf-8',
    );
});
