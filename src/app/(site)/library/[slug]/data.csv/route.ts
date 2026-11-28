import type { NextRequest } from 'next/server';

import { sharesBackendFor } from '@/lib/chat/shareStore';
import { libraryView } from '@/lib/library/admin';
import { libraryCsvQuery, libraryCsvResponse } from '@/lib/library/chartData';
import { artifactBySlug } from '@/lib/library/store';
import { missingProblem, requestInvalidProblem } from '@/lib/proxy/problem';

type Context = { params: Promise<{ slug: string }> };

export const dynamic = 'force-dynamic';

// GET /library/<slug>/data.csv?card=&component_id=&revision=&spec_id=&content_version=
// (text/csv) The data file of chart `card` of a published Library artifact,
// or of its only or first chart without `card`, as `libraryCsvResponse`
// serves it. With `component_id`, `revision`, `spec_id` and
// `content_version`, which the page's link names, the file is that card's on
// that frame. Without them it is on the frame the slot serves. The page's
// link and its Dataset blocks name the address with all four, and robots.txt
// leaves the route open while it closes /api/. The route answers when the
// page does (`libraryView`) and is 404 for any other artifact. Some of the
// four without the others, or a revision that is not a whole number from 1,
// is 400 `request_invalid`.
export const GET = async (request: NextRequest, { params }: Context) => {
    const view = await libraryView();
    const found = view === null ? null : await artifactBySlug((await params).slug);

    if (found?.status !== 'published') {
        return missingProblem('There is no Library artifact at this address.');
    }

    const query = libraryCsvQuery(request.nextUrl.searchParams);

    if (query === null) {
        return requestInvalidProblem(
            'Name a pinned file with component_id, revision, spec_id and content_version, or with none of them.',
        );
    }

    return libraryCsvResponse(sharesBackendFor(request.headers), found.artifact, {
        ...query,
        open: view === 'open',
    });
};
