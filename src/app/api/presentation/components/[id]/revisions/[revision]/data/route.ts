import type { NextRequest } from 'next/server';

import { forward } from '@/lib/proxy/forward';
import { dotSegmentProblem } from '@/lib/proxy/problem';
import { isForwardablePath } from '@/lib/proxy/surfaces';
import { legacyApi } from '@/lib/proxy/sunset';
import { searchApiBase } from '@/lib/searchApi';
import { componentDataTarget } from '@/lib/studio/cardDownload';

// The Presentation API's component export (GET /api/presentation/components/
// {id}/revisions/{revision}/data?format=&bundle=: the frame rows behind one
// revision's shown values, as a file), mirrored under the site's domain. See
// src/lib/proxy/forward, which streams the bytes back with their
// Content-Type and Content-Disposition.
const get = async (
    req: NextRequest,
    { params }: { params: Promise<{ id: string; revision: string }> },
) => {
    const { id, revision } = await params;

    // encodeURIComponent leaves `.` and `..` as they are, so a bare dot id
    // would climb out of the components path once fetch resolves the URL.
    if (!isForwardablePath([id, revision])) {
        return dotSegmentProblem();
    }

    return forward(req, {
        surface: 'api',
        target: componentDataTarget(searchApiBase(), id, revision, req.nextUrl.search),
        unreachable: 'The Presentation API is unreachable.',
    });
};

export const GET = legacyApi(get);
