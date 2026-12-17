import { NextRequest } from 'next/server';

import { getUser } from '@/lib/auth/session';
import { COMPONENT_ID, componentCsvHref, componentPagesEnabled } from '@/lib/components/paths';
import { forward } from '@/lib/proxy/forward';
import { dotSegmentProblem, requestInvalidProblem } from '@/lib/proxy/problem';
import { isForwardablePath } from '@/lib/proxy/surfaces';
import { searchApiBase } from '@/lib/searchApi';
import { componentDataTarget } from '@/lib/studio/cardDownload';
import { visitorToken } from '@/lib/tokens/visitor';

// The Presentation API's component export (GET /api/presentation/components/
// {id}/revisions/{revision}/data?format=&bundle=: the frame rows behind one
// revision's shown values, as a file), mirrored under the site's domain. See
// src/lib/proxy/forward, which streams the bytes back with their
// Content-Type and Content-Disposition.
export const GET = async (
    req: NextRequest,
    { params }: { params: Promise<{ id: string; revision: string }> },
) => {
    const { id, revision } = await params;

    // encodeURIComponent leaves `.` and `..` as they are, so a bare dot id
    // would climb out of the components path once fetch resolves the URL.
    if (!isForwardablePath([id, revision])) {
        return dotSegmentProblem();
    }

    if (componentPagesEnabled() && COMPONENT_ID.test(id)) {
        const query = req.nextUrl.searchParams;

        if (
            !/^[1-9][0-9]{0,9}$/.test(revision) ||
            query.get('format') !== 'csv' ||
            !['true', 'false'].includes(query.get('bundle') ?? '') ||
            [...query.keys()].some((key) => key !== 'format' && key !== 'bundle') ||
            query.size !== 2
        ) {
            return requestInvalidProblem('A component download takes CSV or its version bundle.');
        }

        if (query.get('bundle') === 'true') {
            return new Response(null, {
                status: 307,
                headers: { Location: `/s/${id}/download?revision=${revision}` },
            });
        }

        return forward(req, {
            surface: 'api',
            target: new URL(componentCsvHref(id, Number(revision)), searchApiBase()).href,
            unreachable: 'The component data is unreachable.',
            sessionUser: async () => (await getUser())?.id ?? null,
            visitorToken,
        });
    }

    return forward(req, {
        surface: 'api',
        target: componentDataTarget(searchApiBase(), id, revision, req.nextUrl.search),
        unreachable: 'The Presentation API is unreachable.',
    });
};
