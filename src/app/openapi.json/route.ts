import { NextRequest } from 'next/server';

import { forward } from '@/lib/proxy/forward';
import { rewriteOpenApi } from '@/lib/proxy/openapi';
import { searchApiBase } from '@/lib/searchApi';

// Cut to the paths this host serves. /v2/openapi.json has the contract as dfo-apis serves it.
export const GET = (req: NextRequest) =>
    forward(req, {
        surface: 'api',
        target: `${searchApiBase()}/v2/openapi.json${req.nextUrl.search}`,
        unreachable: 'The DFO APIs are unreachable.',
        rewrite: rewriteOpenApi,
    });
