import type { NextRequest } from 'next/server';

import { sharesBackendFor } from '@/lib/chat/shareStore';
import { citableAddress } from '@/lib/library/citableAddress';
import { libraryView } from '@/lib/library/server';
import { libraryCsvResponse } from '@/lib/library/chartData';
import { artifactBySlug } from '@/lib/library/store';
import { missingProblem } from '@/lib/proxy/problem';

type Context = { params: Promise<{ slug: string }> };

export const dynamic = 'force-dynamic';

// GET /library/<slug>/data.csv?card=&component_id=&revision=&spec_id=&content_version=
// The first chart's file without `card`. The last four values name a card and frame, and without
// them the file is on the frame the slot serves. robots.txt leaves the route open while it closes /api/.
export const GET = async (request: NextRequest, { params }: Context) => {
    const view = await libraryView();
    const found = view === null ? null : await artifactBySlug((await params).slug);

    if (found?.status !== 'published') {
        return missingProblem('There is no Library artifact at this address.');
    }

    return libraryCsvResponse(
        sharesBackendFor(request.headers),
        found.artifact,
        request.nextUrl.searchParams,
        {
            open: view === 'open',
            citeAs: citableAddress(
                found.artifact.shareId,
                view === 'open' ? found.artifact.slug : null,
            ),
        },
    );
};
