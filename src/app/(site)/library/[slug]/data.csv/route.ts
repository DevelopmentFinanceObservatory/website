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
// (text/csv) The data file of chart `card` of a published Library artifact,
// or of its first chart without `card`, served through the share's data
// route as `libraryCsvResponse` describes. With `component_id`, `revision`,
// `spec_id` and `content_version`, which the page's link names, the file is
// that card's on that frame. Without them it is on the frame the slot
// serves. The page's link and its Dataset blocks name the address with all
// four, and robots.txt leaves the route open while it closes /api/. The
// route answers when the page does (`libraryView`) and is 404 for any other
// artifact. Its `Link: rel="cite-as"` header names the share's one citable
// address (`citableAddress`): the artifact's page while the Library is open,
// and the share's page in an admin's preview, as `citableAddressOf` answers
// for the share.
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
