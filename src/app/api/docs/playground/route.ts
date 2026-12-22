import { NextRequest } from 'next/server';

import * as datasetDocuments from '@/app/api/v1/datasets/[...path]/route';
import * as datasetMint from '@/app/api/v1/datasets/route';
import * as graph from '@/app/api/v1/graph/[...path]/route';
import * as components from '@/app/api/v1/presentation/components/[[...path]]/route';
import * as shares from '@/app/api/v1/presentation/shares/[[...path]]/route';
import * as search from '@/app/api/v1/search/[...path]/route';
import * as codes from '@/app/codes/[code]/route';
import { refuseCrossOrigin } from '@/lib/apiKeys/sameOrigin';
import { apiReferenceServed } from '@/lib/docs/reference/reference';
import {
    playgroundCall,
    type PlaygroundHandler,
    type PlaygroundMethod,
    type PlaygroundRoute,
} from '@/lib/proxy/playground';
import { notFoundProblem } from '@/lib/proxy/problem';

// The docs API reference's playground (src/lib/proxy/playground): a call to
// one of the site's /api/v1 routes or /codes/{code}, handed to that route's own handler.
type CatchAll = (
    req: NextRequest,
    context: { params: Promise<{ path: string[] }> },
) => Promise<Response>;

const withPath =
    (handler: CatchAll): PlaygroundHandler =>
    (req, path) =>
        handler(req, { params: Promise.resolve({ path }) });

const handlersOf = (
    route: Partial<Record<PlaygroundMethod, CatchAll>>,
): PlaygroundRoute['handlers'] =>
    Object.fromEntries(
        Object.entries(route).map(([method, handler]) => [method, withPath(handler)]),
    );

// GET /codes/{code} takes exactly one segment.
const codeHandler: PlaygroundHandler = (req, segments) =>
    segments.length === 1
        ? codes.GET(req, { params: Promise.resolve({ code: segments[0]! }) })
        : Promise.resolve(notFoundProblem(req.nextUrl.pathname));

const ROUTES: PlaygroundRoute[] = [
    { prefix: '/codes', segments: 'some', handlers: { GET: codeHandler } },
    { prefix: '/api/v1/search', segments: 'some', handlers: handlersOf(search) },
    {
        prefix: '/api/v1/datasets',
        segments: 'exact',
        handlers: { GET: datasetMint.GET, POST: datasetMint.POST },
    },
    { prefix: '/api/v1/datasets', segments: 'some', handlers: handlersOf(datasetDocuments) },
    { prefix: '/api/v1/graph', segments: 'some', handlers: handlersOf(graph) },
    {
        prefix: '/api/v1/presentation/components',
        segments: 'any',
        handlers: handlersOf(components),
    },
    { prefix: '/api/v1/presentation/shares', segments: 'any', handlers: handlersOf(shares) },
];

export const POST = (req: NextRequest) => {
    // The proxy serves the reference pages' Try-it box, so it answers only
    // while they are served.
    if (!apiReferenceServed(process.env)) {
        return notFoundProblem(req.nextUrl.pathname);
    }

    // A form on another site could POST here with the reader's cookies. The
    // playground's own fetch is same-origin and carries an Origin header.
    const crossOrigin = refuseCrossOrigin(req);

    if (crossOrigin) {
        return crossOrigin;
    }

    return playgroundCall(req, ROUTES, (url, init) => new NextRequest(url, init));
};
