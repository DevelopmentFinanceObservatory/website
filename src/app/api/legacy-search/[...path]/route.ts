import { after, type NextRequest } from 'next/server';

import { getUser } from '@/lib/auth/session';
import { graphV2Enabled } from '@/lib/graph/v2Paths';
import { requestSurface } from '@/lib/proxy/caller';
import { forwardDatasets } from '@/lib/proxy/datasetReads';
import { forward } from '@/lib/proxy/forward';
import { notFoundProblem } from '@/lib/proxy/problem';
import { logAccount } from '@/lib/proxy/requestLog';
import { forwardablePath } from '@/lib/proxy/surfaces';
import { legacySearchTarget } from '@/lib/search/legacySearchPath';
import { searchV2Enabled } from '@/lib/search/searchV2Setting';
import { searchApiBase } from '@/lib/searchApi';

type Context = { params: Promise<{ path: string[] }> };

const proxy = async (request: NextRequest, { params }: Context): Promise<Response> => {
    const { path } = await params;
    const useV2 = path[0] === 'graph' ? graphV2Enabled() : searchV2Enabled();
    if (useV2) return notFoundProblem(request.nextUrl.pathname);

    const rest = forwardablePath(path);
    const target = legacySearchTarget(path, request.method, true);

    if (rest === undefined || !target || requestSurface(request.headers) !== 'website') {
        return notFoundProblem(request.nextUrl.pathname);
    }

    if (target === '/api/search/resolve') {
        after(() =>
            logAccount(
                request.headers,
                '/api/legacy-search/search/resolve',
                async () => (await getUser())?.id ?? null,
            ),
        );
    }

    const upstream = `${searchApiBase()}${target}${request.nextUrl.search}`;

    if (path[0] === 'datasets' && path.length > 1) {
        return forwardDatasets(request, {
            segments: path.slice(1),
            surface: 'datasets',
            target: upstream,
            unreachable: 'The Datasets API is unreachable.',
        });
    }

    return forward(request, {
        surface: 'api',
        target: upstream,
        unreachable: 'The data platform is unreachable.',
    });
};

export const GET = proxy;
export const HEAD = proxy;
export const POST = proxy;
