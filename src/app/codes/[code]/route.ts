import { NextRequest } from 'next/server';

import { codeTarget } from '@/lib/proxy/codes';
import { forward } from '@/lib/proxy/forward';
import { notFoundProblem } from '@/lib/proxy/problem';
import { proxyCodeEntry } from '@/lib/proxy/proxyCodes';
import { searchApiBase } from '@/lib/searchApi';

// At the API's root path, since a problem document's `type` is that root-relative path. The API's
// registry lacks the codes the proxy raises, so they are answered here.
export const GET = async (req: NextRequest, { params }: { params: Promise<{ code: string }> }) => {
    const { code } = await params;
    const proxyEntry = proxyCodeEntry(code);

    if (proxyEntry) {
        return Response.json(proxyEntry, { headers: { 'Cache-Control': 'no-cache' } });
    }

    const target = codeTarget(searchApiBase(), code, req.nextUrl.search);

    if (!target) {
        return notFoundProblem(req.nextUrl.pathname);
    }

    return forward(req, {
        surface: 'api',
        target,
        unreachable: 'The DFO APIs are unreachable.',
    });
};
