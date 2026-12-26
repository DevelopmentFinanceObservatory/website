import { notFoundProblem } from '@/lib/proxy/problem';
import { retiredRoute } from '@/lib/proxy/retiredRoutes';

import type { NextRequest } from 'next/server';

/** Serve the retired public families without forwarding to the removed v1 service. */
function tombstone(req: NextRequest): Response {
    const path = req.nextUrl.pathname.replace(/^\/api\/tombstones(?=\/)/, '/api');

    if (!/^\/api\/(?:v1\/)?(?:search|datasets|graph)(?:\/|$)/.test(path)) {
        return notFoundProblem(path);
    }
    return (
        retiredRoute({
            method: req.method,
            headers: req.headers,
            nextUrl: { pathname: path, search: req.nextUrl.search },
        }) ?? notFoundProblem(path)
    );
}

export const GET = tombstone;
export const HEAD = tombstone;
export const POST = tombstone;
export const PUT = tombstone;
export const PATCH = tombstone;
export const DELETE = tombstone;
export const OPTIONS = tombstone;
