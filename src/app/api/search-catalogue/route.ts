import type { NextRequest } from 'next/server';

import { requestSurface } from '@/lib/proxy/caller';
import { requestInvalidProblem, v2NotFoundProblem, v2ProblemOf } from '@/lib/proxy/problem';
import { forwardSearchCatalogue } from '@/lib/proxy/v2';
import { searchV2Enabled } from '@/lib/search/searchV2Setting';

export const GET = (request: NextRequest): Promise<Response> | Response => {
    if (!searchV2Enabled() || requestSurface(request.headers) !== 'website') {
        return v2NotFoundProblem(request.nextUrl.pathname);
    }

    const params = request.nextUrl.searchParams;
    if (params.size !== 1 || !params.get('place')?.trim()) {
        return v2ProblemOf(requestInvalidProblem('Supply a single place for the catalogue.'));
    }

    return forwardSearchCatalogue(request);
};
