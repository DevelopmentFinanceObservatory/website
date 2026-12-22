import { docsRoute, logDocsRead, textResponse } from '@/lib/docs/llms/log';
import { releasedMarkdown, releasedQuery } from '@/lib/roadmap/released';
import { servedRoadmap } from '@/lib/roadmap/source';

// The Markdown twin of the Roadmap page's Released view, for agents:
// `?tab=<track>` narrows it to one track and
// `?filter=<category>,...` to categories, as on the page. Without `tab` it
// covers every track. A `tab` that names no track answers 404. Dynamic so
// each read follows the served corpus version and reaches the log.
export const dynamic = 'force-dynamic';

// A served version without a roadmap, or no corpus at all, answers 503.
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
