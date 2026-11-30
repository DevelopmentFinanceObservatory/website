import type { NextRequest } from 'next/server';
import { after } from 'next/server';

import { sharesBackendFor } from '@/lib/chat/shareStore';
import { libraryView } from '@/lib/library/server';
import { libraryEmbedTextResponse } from '@/lib/library/chartData';
import { artifactBySlug } from '@/lib/library/store';
import { SITE_ORIGIN } from '@/lib/site';

type Context = { params: Promise<{ slug: string }> };

export const dynamic = 'force-dynamic';

// GET /library/<slug>/embed-text → { lines, links, complete }, the text the
// artifact page's embed code carries after the frame (`libraryEmbedText`),
// with a longer wait for the cards than the page gives. The route answers
// when the page does (`libraryView`) and is 404 for any other artifact. See
// `libraryEmbedTextResponse` in src/lib/library/chartData.
export const GET = async (request: NextRequest, { params }: Context) => {
    const view = await libraryView();
    const found = view === null ? null : await artifactBySlug((await params).slug);

    return libraryEmbedTextResponse(
        sharesBackendFor(request.headers),
        found?.status === 'published' ? found.artifact : null,
        SITE_ORIGIN,
        { waitUntil: after },
    );
};
