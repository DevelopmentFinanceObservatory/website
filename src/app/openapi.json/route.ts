import { NextRequest } from 'next/server';

import { forward } from '@/lib/proxy/forward';
import { rewriteOpenApi } from '@/lib/proxy/openapi';
import { searchApiBase } from '@/lib/searchApi';

// dfo-apis's `/v2` contract, cut to the paths this host serves and addressed
// to it (src/lib/proxy/openapi). The contract as dfo-apis serves it is at
// /v2/openapi.json (src/app/v2).
export const GET = (req: NextRequest) =>
    forward(req, {
        surface: 'api',
        target: `${searchApiBase()}/v2/openapi.json${req.nextUrl.search}`,
        unreachable: 'The DFO APIs are unreachable.',
        rewrite: rewriteOpenApi,
    });
